/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { ReactNode } from 'react';
import type * as TsxCommonJsApi from 'tsx/cjs/api';
import type * as TsxEsmApi from 'tsx/esm/api';
import type { ScopedImport } from 'tsx/esm/api';

import type { LoadedStudioConfig } from '../config';
import { appProblems } from '../model/app_problems';
import {
  isStudioConfig,
  STUDIO_CONFIG_EXPORT,
  studioConfigExport,
} from '../model/config_export';
import { errorMessage } from '../model/error_message';
import { featuredProblems, runtimePrimitiveTypes } from '../model/featured';
import { imagesProblem } from '../model/images';
import { isRecord } from '../model/is_record';
import { applyPresets, presetProblems } from '../model/presets';
import { withSnapshotFrame } from '../model/snapshot_frame';

import { PACKAGE_DIR, RUNS_FROM_SOURCE } from './app_bundle';
import { importNative, moduleUrl } from './node_module.cjs';
import { EUI_PACKAGES, isInside, projectDirectory } from './project_resolution';
import type { ResolveHooksData } from './resolve_hooks';
import { patchRequire, resolveSync } from './resolve_hooks';
import { resolveStylesheetFiles } from './stylesheet_files';

export type ConfigLoader = 'none' | 'tsx';

export const DEFAULT_CONFIG_NAMES = [
  'isomer-studio.config.ts',
  'isomer-studio.config.tsx',
  'isomer-studio.config.js',
] as const;

/** The first default config name that exists in `cwd`. */
export const findDefaultConfig = (cwd: string): string | undefined =>
  DEFAULT_CONFIG_NAMES.map((name) => resolve(cwd, name)).find((path) =>
    existsSync(path)
  );

/** `config` against `cwd`, or the first default name that exists there. */
export const resolveConfigPath = (cwd: string, config?: string): string => {
  if (config !== undefined) {
    const path = resolve(cwd, config);
    if (!existsSync(path)) {
      throw new Error(`No Studio config at ${path}.`);
    }
    return path;
  }
  const found = findDefaultConfig(cwd);
  if (found === undefined) {
    throw new Error(
      `No Studio config in ${cwd}. Run \`npx @elastic/isomer-studio init\` to create one, or pass --config.`
    );
  }
  return found;
};

const reactDirectory = (from: string): string | undefined => {
  try {
    return dirname(
      realpathSync(createRequire(from).resolve('react/package.json'))
    );
  } catch {
    return undefined;
  }
};

/** The installed entry of `@elastic/isomer-runtime` as seen from `configPath`; its `exports` hide `package.json`. */
const runtimeEntry = (configPath: string): string | undefined => {
  try {
    return createRequire(configPath).resolve('@elastic/isomer-runtime');
  } catch {
    return undefined;
  }
};

/** Throws unless the config resolves React 18, which EUI needs, and `@elastic/isomer-runtime` resolves the same copy. */
export const assertSingleReact = (configPath: string): void => {
  const configReact = reactDirectory(configPath);
  if (configReact === undefined) {
    throw new Error(
      `React is not installed where the Studio config is: ${configPath}. Install react@18 and react-dom@18.`
    );
  }
  const { version } = JSON.parse(
    readFileSync(join(configReact, 'package.json'), 'utf8')
  ) as { version?: unknown };
  if (typeof version !== 'string' || !version.startsWith('18.')) {
    throw new Error(
      `Isomer Studio needs React 18, which EUI requires; ${configPath} resolves React ${String(version)}.`
    );
  }
  const entry = runtimeEntry(configPath);
  const runtimeReact = entry === undefined ? undefined : reactDirectory(entry);
  if (runtimeReact !== undefined && runtimeReact !== configReact) {
    throw new Error(
      [
        'The Studio config and @elastic/isomer-runtime resolve different copies of React:',
        `  config:  ${configReact}`,
        `  runtime: ${runtimeReact}`,
        'Install one React for both, for example by deduplicating your lockfile.',
      ].join('\n')
    );
  }
};

/** `@elastic/eui`'s peers, which pnpm must resolve alike for the config and the Studio to share one EUI. */
const EUI_PEERS = [
  'react',
  'react-dom',
  '@emotion/react',
  '@emotion/css',
  '@elastic/eui-theme-borealis',
  '@elastic/datemath',
  'moment',
] as const;

const packageDirectory = (name: string, from: string): string | undefined => {
  try {
    return dirname(
      realpathSync(createRequire(from).resolve(`${name}/package.json`))
    );
  } catch {
    return undefined;
  }
};

const studioVersions = (studioDir: string): Record<string, string> => {
  const { dependencies = {}, peerDependencies = {} } = JSON.parse(
    readFileSync(join(studioDir, 'package.json'), 'utf8')
  ) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  return { ...peerDependencies, ...dependencies };
};

const packageVersion = (dir: string): unknown =>
  (
    JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      version?: unknown;
    }
  ).version;

/** The EUI, theme and Emotion copies the config resolves, beside the Studio's version of each; one the config cannot resolve is left out. */
const sharedEuiCopies = (configPath: string, studioDir: string) => {
  const versions = studioVersions(studioDir);
  return EUI_PACKAGES.flatMap((name) => {
    const config = packageDirectory(name, configPath);
    return config === undefined
      ? []
      : [
          {
            name,
            config,
            version: packageVersion(config),
            studio: versions[name],
          },
        ];
  });
};

/**
 * Throws when the Studio is installed inside the project and resolves EUI, its theme or Emotion to a copy other than the config's.
 * Such a Studio resolves its own imports there, so it must reach the config's very copy; one outside the project loads the config's copy in place of its own.
 */
export const assertSingleEui = (
  configPath: string,
  studioDir: string = PACKAGE_DIR
): void => {
  if (!isInside(projectDirectory(configPath), realpathSync(studioDir))) {
    return;
  }
  const studioPackage = join(studioDir, 'package.json');
  const mismatched = sharedEuiCopies(configPath, studioDir).flatMap((copy) => {
    const studioCopy = packageDirectory(copy.name, studioPackage);
    return studioCopy === copy.config ? [] : [{ ...copy, studioCopy }];
  });
  if (!mismatched.length) {
    return;
  }
  const versions = studioVersions(studioDir);
  const wanted = ['@elastic/eui', ...EUI_PEERS].map((name) =>
    versions[name] === undefined ? name : `${name}@${versions[name]}`
  );
  throw new Error(
    [
      'The Studio config and the Studio installed beside it resolve different copies of packages they share:',
      ...mismatched.flatMap(({ name, config, version, studio, studioCopy }) => [
        `  ${name}`,
        `    config: ${String(version)} at ${config}`,
        `    studio: ${studio ?? '(not a dependency)'}${studioCopy === undefined ? '' : ` at ${studioCopy}`}`,
      ]),
      `Install one copy of each for both, for example by deduplicating your lockfile, with EUI's peers resolved alike: ${wanted.join(', ')}.`,
    ].join('\n')
  );
};

/** Names each of EUI, its theme and Emotion that the config resolves at a version other than the one the Studio was released with, which the Studio then runs on. */
export const euiVersionWarning = (
  configPath: string,
  studioDir: string = PACKAGE_DIR
): string | undefined => {
  const differing = sharedEuiCopies(configPath, studioDir).filter(
    ({ version, studio }) => studio !== undefined && version !== studio
  );
  return differing.length
    ? [
        "The Studio runs on the config's versions of packages it shares with it, which differ from the versions it was released with:",
        ...differing.map(
          ({ name, version, studio }) =>
            `  ${name}: config ${String(version)}, studio ${String(studio)}`
        ),
      ].join('\n')
    : undefined;
};

/** The `tsconfig.json` nearest the config, which `tsx` applies to the files it includes. */
export const nearestTsconfig = (configPath: string): string | undefined => {
  for (let dir = dirname(configPath); ; dir = dirname(dir)) {
    const candidate = join(dir, 'tsconfig.json');
    if (existsSync(candidate)) {
      return candidate;
    }
    if (dirname(dir) === dir) {
      return undefined;
    }
  }
};

/** Registers `tsx`'s CommonJS and ESM hooks under one namespace, as `tsImport` does; the CommonJS hook reads `TSX_TSCONFIG_PATH` as it registers. */
const registerTsx = async (
  tsconfig: string | undefined
): Promise<ScopedImport> => {
  // Both as ESM: on a Node that lacks CommonJS reload for `registerHooks`, tsx's CommonJS build of `tsx/esm/api` registers its loader at a path that does not exist.
  const [{ register: registerCommonJs }, { register: registerEsm }] =
    (await Promise.all([
      importNative('tsx/cjs/api'),
      importNative('tsx/esm/api'),
    ])) as [typeof TsxCommonJsApi, typeof TsxEsmApi];
  const previous = process.env.TSX_TSCONFIG_PATH;
  if (tsconfig !== undefined) {
    process.env.TSX_TSCONFIG_PATH = tsconfig;
  }
  try {
    const namespace = randomUUID();
    registerCommonJs({ namespace });
    return registerEsm({
      namespace,
      ...(tsconfig === undefined ? {} : { tsconfig }),
    }).import;
  } finally {
    if (previous === undefined) {
      delete process.env.TSX_TSCONFIG_PATH;
    } else {
      process.env.TSX_TSCONFIG_PATH = previous;
    }
  }
};

/**
 * `@elastic/isomer-runtime` as the config sees it, required when presets need it rather than when this module loads,
 * so it and the `react-dom/server` it reaches resolve through the project's hooks to the project's React.
 */
const runtimeFrom = (
  configPath: string
): typeof import('@elastic/isomer-runtime') =>
  createRequire(configPath)(
    '@elastic/isomer-runtime'
  ) as typeof import('@elastic/isomer-runtime');

/** The Studio config a module namespace default-exports, or exports as `studioConfig`, or an error naming `configPath`. */
export const studioConfigFrom = (
  namespace: unknown,
  configPath: string,
  studioDir: string = PACKAGE_DIR
): LoadedStudioConfig => {
  const exported = studioConfigExport(namespace);
  if (!isStudioConfig(exported)) {
    throw new Error(
      `${configPath} must default-export, or export as \`${STUDIO_CONFIG_EXPORT}\`, a Studio config: { runtime, ... } or { presets, ... }.`
    );
  }
  const presets = presetProblems(exported);
  if (presets.length) {
    throw new Error(
      [
        `${configPath} has invalid presets:`,
        ...presets.map((line) => `  ${line}`),
      ].join('\n')
    );
  }
  let config: LoadedStudioConfig;
  try {
    config = applyPresets(exported, (options) =>
      runtimeFrom(configPath).createIsomerRuntime(options)
    );
  } catch (error) {
    throw new Error(`${configPath}: ${errorMessage(error)}`);
  }
  const images = imagesProblem(config);
  if (images) {
    throw new Error(`${configPath}: ${images}`);
  }
  const problems = appProblems(config.apps);
  if (problems.length) {
    throw new Error(
      [
        `${configPath} has invalid apps:`,
        ...problems.map((line) => `  ${line}`),
      ].join('\n')
    );
  }
  const featured = featuredProblems(
    config.featured,
    runtimePrimitiveTypes(config.runtime)
  );
  if (featured.length) {
    throw new Error(
      [
        `${configPath} has invalid featured primitives:`,
        ...featured.map((line) => `  ${line}`),
      ].join('\n')
    );
  }
  try {
    resolveStylesheetFiles(config, configPath);
  } catch (error) {
    throw new Error(`${configPath}: ${errorMessage(error)}`);
  }
  assertSingleEui(configPath, studioDir);
  return withSnapshotFrame(config);
};

let registeredProject: string | undefined;

/** Applies the Studio's module resolution to every later `import` in this process; a process serves one project. */
export const registerProjectResolution = (configPath: string): void => {
  const projectDir = projectDirectory(configPath);
  if (registeredProject !== undefined) {
    if (registeredProject !== projectDir) {
      throw new Error(
        `Module resolution is registered for ${registeredProject}, not ${projectDir}.`
      );
    }
    return;
  }
  registeredProject = projectDir;
  const data: ResolveHooksData = { projectDir, studioDir: PACKAGE_DIR };
  // Node 22.15 and later; before it, `register` covers `import` and `patchRequire` covers `require`.
  const { registerHooks }: { registerHooks?: typeof nodeModule.registerHooks } =
    nodeModule;
  if (registerHooks) {
    registerHooks({ resolve: resolveSync(data) });
    return;
  }
  nodeModule.register(
    `./resolve_hooks${RUNS_FROM_SOURCE ? '.ts' : '.js'}`,
    moduleUrl,
    { data }
  );
  patchRequire(data);
};

export type StudioModuleImporter = (path: string) => Promise<unknown>;

/**
 * Imports the config and the modules it names into one module graph, compiled with the config's nearest `tsconfig.json`.
 * Each `tsx` namespace is a separate graph, so a package both import would otherwise load twice.
 */
export const createStudioImporter = (
  configPath: string,
  { loader = 'tsx' }: { loader?: ConfigLoader | undefined } = {}
): StudioModuleImporter => {
  if (loader === 'none') {
    return (path) => importNative(pathToFileURL(path).href);
  }
  let scoped: Promise<ScopedImport> | undefined;
  return async (path) => {
    scoped ??= registerTsx(nearestTsconfig(configPath));
    const imported: unknown = await (
      await scoped
    )(pathToFileURL(path).href, moduleUrl);
    return imported;
  };
};

/** Imports the config's default or `studioConfig` export in Node; `tsx` compiles TypeScript and leaves resolution to Node. */
export const loadStudioConfig = async (
  configPath: string,
  {
    loader,
    studioDir = PACKAGE_DIR,
    importModule = createStudioImporter(configPath, { loader }),
  }: {
    loader?: ConfigLoader | undefined;
    studioDir?: string | undefined;
    importModule?: StudioModuleImporter | undefined;
  } = {}
): Promise<LoadedStudioConfig> => {
  assertSingleReact(configPath);
  return studioConfigFrom(
    await importModule(configPath),
    configPath,
    studioDir
  );
};

const isRenderToString = (
  value: unknown
): value is (node: ReactNode) => string => typeof value === 'function';

/** `react-dom/server`'s `renderToString`, from the config's own React. */
export const loadRenderToString = (
  configPath: string
): ((node: ReactNode) => string) => {
  const server: unknown = createRequire(configPath)('react-dom/server');
  const renderToString = isRecord(server) ? server.renderToString : undefined;
  if (!isRenderToString(renderToString)) {
    throw new Error('react-dom/server has no renderToString.');
  }
  return renderToString;
};
