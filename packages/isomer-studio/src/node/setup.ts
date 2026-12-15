/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { Plugin as EsbuildPlugin } from 'esbuild';
import type { Plugin as VitePlugin } from 'vite';

import { isRecord } from '../model/is_record';

import { importNative } from './node_module.cjs';
import { loadVite } from './vite';

interface SetupTransformInput {
  path: string;
  source: string;
}

interface SetupTransformResult {
  code: string;
  watchFiles?: readonly string[] | undefined;
}

type SetupTransform = (
  input: SetupTransformInput
) => string | SetupTransformResult | Promise<string | SetupTransformResult>;

export interface StudioSetup {
  transforms: Readonly<Record<string, SetupTransform>>;
  /** Installed packages whose sources import transformed files: Vite compiles them for the server and serves them unbundled to the browser. */
  transformPackages?: readonly string[] | undefined;
}

const isStudioSetup = (value: unknown): value is StudioSetup =>
  isRecord(value) &&
  isRecord(value.transforms) &&
  !Array.isArray(value.transforms) &&
  Object.entries(value.transforms).every(
    ([ext, transform]) =>
      /^\.[\w-]+$/.test(ext) && typeof transform === 'function'
  ) &&
  (value.transformPackages === undefined ||
    (Array.isArray(value.transformPackages) &&
      value.transformPackages.every(
        (name: unknown) => typeof name === 'string'
      )));

/** Modules and data Vite and esbuild load themselves; CSS and Vite's asset types are asked of Vite. */
const BUNDLER_EXTENSIONS = new Set([
  '.cjs',
  '.cts',
  '.js',
  '.json',
  '.jsx',
  '.mjs',
  '.mts',
  '.ts',
  '.tsx',
  '.wasm',
]);

/** Extensions Studio's bundlers already load, where a transform would give a different value in Vite than in esbuild. */
const bundlerOwnedExtensions = async (
  extensions: readonly string[]
): Promise<string[]> => {
  const { vite } = await loadVite();
  const { assetsInclude } = await vite.resolveConfig(
    { configFile: false, logLevel: 'silent' },
    'serve'
  );
  return extensions.filter((extension) => {
    const file = `file${extension}`;
    return (
      BUNDLER_EXTENSIONS.has(extension.toLowerCase()) ||
      vite.isCSSRequest(file) ||
      assetsInclude(file)
    );
  });
};

export const loadStudioSetup = async (
  path: string | undefined
): Promise<StudioSetup | undefined> => {
  if (path === undefined) {
    return undefined;
  }
  try {
    const module: unknown = await importNative(pathToFileURL(path).href);
    const setup = isRecord(module) ? module.default : undefined;
    if (!isStudioSetup(setup)) {
      throw new Error(
        'Expected a default export with transforms keyed by extension and optional transformPackages package names.'
      );
    }
    const owned = await bundlerOwnedExtensions(Object.keys(setup.transforms));
    if (owned.length > 0) {
      throw new Error(
        `Studio already loads ${owned.join(', ')} files, so a setup cannot transform them.`
      );
    }
    return setup;
  } catch (error) {
    throw new Error(
      `${path}: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      }
    );
  }
};

const transformFile = async (
  path: string,
  setup: StudioSetup
): Promise<{ code: string; watchFiles: string[] } | undefined> => {
  const extension = extname(path);
  const transform = Object.hasOwn(setup.transforms, extension)
    ? setup.transforms[extension]
    : undefined;
  if (transform === undefined) {
    return undefined;
  }
  const result = await transform({
    path,
    source: await readFile(path, 'utf8'),
  });
  const { code, watchFiles = [] } =
    typeof result === 'string' ? { code: result } : result;
  return {
    code,
    watchFiles: watchFiles.map((file) => resolve(dirname(path), file)),
  };
};

export const studioViteTransforms = (setup: StudioSetup): VitePlugin => ({
  name: 'isomer-studio-file-transforms',
  async load(id) {
    if (id.includes('?') || id.startsWith('\0')) {
      return undefined;
    }
    const transformed = await transformFile(id, setup);
    if (transformed === undefined) {
      return undefined;
    }
    for (const file of transformed.watchFiles) {
      this.addWatchFile(file);
    }
    return { code: transformed.code, moduleType: 'js' };
  },
});

export const studioEsbuildTransforms = (setup: StudioSetup): EsbuildPlugin => ({
  name: 'isomer-studio-file-transforms',
  setup(build) {
    const extensions = Object.keys(setup.transforms);
    if (extensions.length === 0) {
      return;
    }
    const filter = new RegExp(
      `\\.(${extensions.map((ext) => ext.slice(1)).join('|')})$`
    );
    build.onLoad({ filter, namespace: 'file' }, async ({ path }) => {
      const transformed = await transformFile(path, setup);
      return (
        transformed && {
          contents: transformed.code,
          loader: 'js',
          resolveDir: dirname(path),
          watchFiles: [path, ...transformed.watchFiles],
        }
      );
    });
  },
});

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * Loads `.cjs` files in the server-side graph with Node's own `require`, as the default loader does, since Vite's module runner evaluates every local file as ESM.
 * Named exports are the CommonJS module's keys when Vite loads it.
 */
export const nativeCommonJs = (): VitePlugin => ({
  name: 'isomer-studio-native-commonjs',
  enforce: 'pre',
  applyToEnvironment: (environment) => environment.name === 'ssr',
  load(id) {
    if (id.includes('?') || id.startsWith('\0') || !id.endsWith('.cjs')) {
      return undefined;
    }
    const require = createRequire(id);
    // Vite reloads this wrapper when the file changes, so the module must not come from Node's cache.
    delete require.cache[id];
    const exported: unknown = require(id);
    const names =
      exported !== null &&
      (typeof exported === 'object' || typeof exported === 'function')
        ? Object.keys(exported).filter(
            (name) => name !== 'default' && IDENTIFIER.test(name)
          )
        : [];
    const path = JSON.stringify(id);
    return {
      code: [
        "import { createRequire } from 'node:module';",
        `const exported = createRequire(${path})(${path});`,
        'export default exported;',
        ...names.map(
          (name) => `export const ${name} = exported[${JSON.stringify(name)}];`
        ),
      ].join('\n'),
      moduleType: 'js',
    };
  },
});
