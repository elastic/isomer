/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';
import semver from 'semver';

import { checkDeclarations } from './packed_declarations.js';
import {
  consumerEnv,
  failOnWarning,
  importEntries,
  linkDirectory,
  requireEntries,
  requireWithoutPeers,
} from './packed_require.js';
import {
  isPublishable,
  repoRoot,
  unpublishableReferences,
  workspacePackages,
} from './workspace_packages.js';

const workspace = workspacePackages();
// Every package that publishes, or will once seeded: the packed tarball of each must import with
// only its declared dependencies and required peers beside it.
const publishing = workspace.filter(({ manifest }) => isPublishable(manifest));
const packageNames = publishing.map(({ manifest }) => manifest.name);

const references = unpublishableReferences(
  workspace.map(({ manifest }) => manifest)
);
if (references.length > 0) {
  for (const reference of references) {
    console.error(reference);
  }
  process.exit(1);
}
const tempDir = mkdtempSync(join(tmpdir(), 'isomer-pack-consumer-'));
// For an `--input-type=module` eval, whose top-level `await` exits 13 if it never settles.
const requireHere =
  "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);";

const packPackage = (packageName) => {
  const folder = packageName.slice(packageName.lastIndexOf('/') + 1);
  const packageDir = join(repoRoot, 'packages', folder);
  const sourceDir = packageDir;
  const packOutput = execFileSync(
    'pnpm',
    ['pack', '--json', '--pack-destination', tempDir],
    { cwd: packageDir, encoding: 'utf-8' }
  );
  const { filename } = JSON.parse(packOutput);
  const extractDir = join(tempDir, 'extract', folder);
  mkdirSync(extractDir, { recursive: true });
  execFileSync('tar', ['-xzf', filename, '-C', extractDir]);

  const dir = join(extractDir, 'package');
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'));
  return { dir, manifest, sourceDir };
};

/** Where pnpm installed `dependency` for the workspace package, or `undefined`. */
const installedDependency = (pkg, dependency) =>
  [
    join(pkg.sourceDir, 'node_modules', dependency),
    join(repoRoot, 'node_modules', dependency),
  ].find((candidate) => existsSync(candidate));

/** Required peers whose installed version falls outside the package's own range. */
const unsatisfiedPeers = (pkg) =>
  Object.entries(pkg.manifest.peerDependencies ?? {}).filter(
    ([peer, range]) => {
      if (
        packageNames.includes(peer) ||
        pkg.manifest.peerDependenciesMeta?.[peer]?.optional === true
      ) {
        return false;
      }
      const manifestPath = resolve(
        repoRoot,
        'node_modules',
        peer,
        'package.json'
      );
      return (
        existsSync(manifestPath) &&
        !semver.satisfies(
          JSON.parse(readFileSync(manifestPath, 'utf-8')).version,
          range
        )
      );
    }
  );

const exportSpecifiers = ({ name, exports: exportMap = {} }) =>
  Object.keys(exportMap).map((key) =>
    key === '.' ? name : `${name}/${key.slice(2)}`
  );

/** Entries that only Node loads, so they bundle for Node alone. */
const NODE_ONLY_ENTRIES = new Set([
  '@elastic/isomer-image-takumi',
  '@elastic/isomer-runtime/testing',
  '@elastic/isomer-sdk/testing',
]);

/** Entries that load optional peers, and those peers; every other entry imports without them. */
const OPTIONAL_PEER_ENTRIES = new Map([
  ['@elastic/isomer-runtime', ['react-dom']],
  ['@elastic/isomer-runtime/html', ['react-dom']],
  ['@elastic/isomer-runtime/snapshot', ['react-dom']],
  ['@elastic/isomer-runtime/testing', ['react-dom']],
  [
    '@elastic/isomer-primitives-charts/testing',
    ['@elastic/isomer-runtime', 'react-dom'],
  ],
]);

/**
 * Bundles one packed entry's ESM build with esbuild, as a consumer's bundler would.
 * Isomer packages are bundled from their packed `lib/esm`; the package's own
 * dependencies and peers stay external, as installed beside it.
 */
const bundleEsm = (specifier, resolveDir, manifest, platform, outfile) =>
  build({
    stdin: {
      contents: `export * from '${specifier}';\n`,
      resolveDir,
      loader: 'js',
    },
    outfile,
    bundle: true,
    format: 'esm',
    platform,
    target: 'es2022',
    // Stated conditions replace esbuild's defaults, and `module` is the one every bundler sets.
    conditions: platform === 'node' ? ['module', 'node'] : ['module'],
    external: [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ].filter((name) => !name.startsWith('@elastic/isomer-')),
    // A Node bundle that keeps a CommonJS dependency's `require` calls needs one.
    banner:
      platform === 'node'
        ? {
            js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
          }
        : {},
    logLevel: 'warning',
    write: platform === 'node',
  });

try {
  const packages = new Map();
  for (const packageName of packageNames) {
    const pkg = packPackage(packageName);
    const unsatisfied = unsatisfiedPeers(pkg);
    if (unsatisfied.length > 0) {
      console.log(
        `${packageName}: skipped, installed ${unsatisfied.map(([peer, range]) => `${peer} is outside ${range}`).join(', ')}.`
      );
      continue;
    }
    packages.set(packageName, pkg);
  }

  // Every packed package gets its dependencies before any is imported, since
  // one package's import loads another's packed copy.
  const requiredPeersOf = new Map();
  for (const [packageName, pkg] of packages) {
    const dependencies = Object.keys(pkg.manifest.dependencies ?? {});
    const requiredPeers = Object.keys(
      pkg.manifest.peerDependencies ?? {}
    ).filter(
      (peer) => pkg.manifest.peerDependenciesMeta?.[peer]?.optional !== true
    );

    for (const dependency of dependencies) {
      const packedDependency = packages.get(dependency);
      const installed = installedDependency(pkg, dependency);
      if (packedDependency) {
        linkDirectory(
          packedDependency.dir,
          join(pkg.dir, 'node_modules', dependency)
        );
      } else if (installed) {
        linkDirectory(installed, join(pkg.dir, 'node_modules', dependency));
      } else {
        throw new Error(
          `${packageName}: dependency "${dependency}" is not installed`
        );
      }
    }

    for (const peer of requiredPeers) {
      const installedPeer =
        packages.get(peer)?.dir ?? resolve(repoRoot, 'node_modules', peer);
      if (!existsSync(installedPeer)) {
        throw new Error(
          `${packageName}: required peer "${peer}" is not installed`
        );
      }
      linkDirectory(installedPeer, join(pkg.dir, 'node_modules', peer));
      for (const dependency of dependencies) {
        const packedDependency = packages.get(dependency);
        if (packedDependency?.manifest.peerDependencies?.[peer]) {
          linkDirectory(
            installedPeer,
            join(packedDependency.dir, 'node_modules', peer)
          );
        }
      }
    }
    requiredPeersOf.set(packageName, requiredPeers);
  }

  for (const [packageName, pkg] of packages) {
    const requiredPeers = requiredPeersOf.get(packageName);
    const consumerDir = join(tempDir, 'consumers', packageName);
    linkDirectory(pkg.dir, join(consumerDir, 'node_modules', packageName));
    const specifiers = exportSpecifiers(pkg.manifest);

    // Node loads the CommonJS build, by `require()` and by `import()`, with optional peers only for the entries that need them.
    const plainEntries = specifiers.filter(
      (specifier) => !OPTIONAL_PEER_ENTRIES.has(specifier)
    );
    const optionalPeerEntries = specifiers.filter((specifier) =>
      OPTIONAL_PEER_ENTRIES.has(specifier)
    );
    const optionalPeers = new Set(
      optionalPeerEntries.flatMap((specifier) =>
        OPTIONAL_PEER_ENTRIES.get(specifier)
      )
    );
    const typesPackages = new Map(
      ['node', 'react'].map((types) => [
        types,
        resolve(repoRoot, 'node_modules', '@types', types),
      ])
    );
    if (optionalPeers.size === 0) {
      requireEntries(plainEntries, consumerDir);
      importEntries(plainEntries, consumerDir);
    } else {
      const isolatedConsumer = requireWithoutPeers(
        pkg,
        plainEntries,
        optionalPeers,
        tempDir,
        packages,
        typesPackages
      );
      for (const [types, dir] of typesPackages) {
        linkDirectory(
          dir,
          join(isolatedConsumer, 'node_modules', '@types', types)
        );
      }
      checkDeclarations(plainEntries, isolatedConsumer);
    }
    // A packed package these entries load that declares the same peer, even as optional, needs it too.
    const loaded = [
      ...Object.keys(pkg.manifest.dependencies ?? {}),
      ...optionalPeers,
    ].flatMap((name) => packages.get(name) ?? []);
    for (const peer of optionalPeers) {
      const installedPeer =
        packages.get(peer)?.dir ?? resolve(repoRoot, 'node_modules', peer);
      linkDirectory(installedPeer, join(pkg.dir, 'node_modules', peer));
      for (const other of loaded) {
        if (other.manifest.peerDependencies?.[peer]) {
          linkDirectory(installedPeer, join(other.dir, 'node_modules', peer));
        }
      }
    }
    if (optionalPeerEntries.length > 0) {
      requireEntries(optionalPeerEntries, consumerDir);
      importEntries(optionalPeerEntries, consumerDir);
    }

    // The ESM build is for bundlers: each entry must bundle, and the Node bundle must import.
    const bundleDir = join(pkg.dir, '.esm-check');
    for (const [index, specifier] of specifiers.entries()) {
      const platforms = NODE_ONLY_ENTRIES.has(specifier)
        ? ['node']
        : ['node', 'browser'];
      for (const platform of platforms) {
        const outfile = join(bundleDir, `${index}.${platform}.mjs`);
        await bundleEsm(
          specifier,
          consumerDir,
          pkg.manifest,
          platform,
          outfile
        );
        if (platform === 'node') {
          execFileSync(
            process.execPath,
            [
              '--input-type=module',
              '--eval',
              `${failOnWarning} await import(${JSON.stringify(pathToFileURL(outfile).href)})`,
            ],
            { cwd: consumerDir, env: consumerEnv(), stdio: 'inherit' }
          );
        }
      }
    }
    rmSync(bundleDir, { force: true, recursive: true });

    const platforms = specifiers.some(
      (specifier) => !NODE_ONLY_ENTRIES.has(specifier)
    )
      ? 'node and browser'
      : 'node';
    console.log(
      `${packageName}: ${specifiers.length} packed entry point(s) require and import in Node, and bundle as ESM for ${platforms}, with required peers (${requiredPeers.join(', ')}).`
    );
  }

  // The packed `./core` must load no React DOM by either module system, though React DOM is installed.
  const runtimeName = '@elastic/isomer-runtime';
  if (packages.has(runtimeName)) {
    const loadsReactDom = (load) =>
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          `${failOnWarning} ${requireHere} ${load}; process.stdout.write(String(Object.keys(require.cache).some((file) => /[\\\\/]react-dom[\\\\/]/.test(file))));`,
        ],
        {
          cwd: join(tempDir, 'consumers', runtimeName),
          env: consumerEnv(),
          encoding: 'utf-8',
        }
      ) === 'true';
    const core = `${runtimeName}/core`;
    for (const load of [`require('${core}')`, `await import('${core}')`]) {
      if (loadsReactDom(load)) {
        throw new Error(`${load} loads react-dom`);
      }
    }
    for (const load of [
      `require('${runtimeName}')`,
      `await import('${runtimeName}')`,
    ]) {
      if (!loadsReactDom(load)) {
        throw new Error(
          `${load} loads no react-dom, so this check proves nothing`
        );
      }
    }
    console.log(`${core}: the packed entry loads no react-dom.`);
  }

  // Unit tests start the PDF worker from TypeScript source; a consumer gets the packed worker.
  const takumiName = '@elastic/isomer-image-takumi';
  if (packages.has(takumiName)) {
    const takumiConsumerDir = join(tempDir, 'consumers', takumiName);
    const renderPdf = `const backend = createTakumiImageBackend();
const pdf = await backend.pdf({ pages: [{ html: '<div style="width:64px;height:64px;background:red"></div>' }], css: '', width: 64, height: 64 });
await backend.close();
if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('rendered no PDF');`;
    // The ESM build is for bundlers, so its PDF renders through a bundle of it.
    const takumi = packages.get(takumiName);
    const bundle = join(takumi.dir, '.esm-check', 'pdf.node.mjs');
    await bundleEsm(
      takumiName,
      takumiConsumerDir,
      takumi.manifest,
      'node',
      bundle
    );
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `${failOnWarning} const { createTakumiImageBackend } = await import(${JSON.stringify(pathToFileURL(bundle).href)});\n${renderPdf}`,
      ],
      { cwd: takumiConsumerDir, stdio: 'inherit' }
    );
    rmSync(dirname(bundle), { force: true, recursive: true });
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `${failOnWarning} ${requireHere} const { createTakumiImageBackend } = require('${takumiName}');\n${renderPdf}`,
      ],
      { cwd: takumiConsumerDir, stdio: 'inherit' }
    );
    console.log(
      `${takumiName}: an ESM bundle of the packed entry and its require each rendered a PDF on the packed worker.`
    );
  }

  // Declarations compile with `skipLibCheck` off against the installed React types.
  for (const types of ['node', 'react', 'react-dom']) {
    linkDirectory(
      resolve(repoRoot, 'node_modules', '@types', types),
      join(tempDir, 'node_modules', '@types', types)
    );
  }
  const typesConsumerDir = join(tempDir, 'consumers', 'types');
  const specifiers = [...packages].flatMap(([packageName, pkg]) => {
    linkDirectory(pkg.dir, join(typesConsumerDir, 'node_modules', packageName));
    return exportSpecifiers(pkg.manifest);
  });
  mkdirSync(typesConsumerDir, { recursive: true });
  // Takumi's dependencies expose subpath types through `exports`, which `node10` cannot read.
  checkDeclarations(
    specifiers,
    typesConsumerDir,
    new Set(['@elastic/isomer-image-takumi'])
  );

  // `assertPackRegistrationComplete` loads files by itself, so each module
  // system's build must load a primitive directory.
  const sdkName = '@elastic/isomer-sdk';
  const sdkConsumerDir = join(tempDir, 'consumers', sdkName);
  const primitivesDir = join(tempDir, 'registration', 'primitives');
  mkdirSync(join(primitivesDir, 'demo'), { recursive: true });
  writeFileSync(
    join(primitivesDir, 'demo', 'index.ts'),
    "exports.demoPrimitive = { type: 'demo', catalog: {}, schema: {}, renderers: {} };\n"
  );
  // `require()` refuses a module with top-level `await`; Node's `import()` loads it.
  mkdirSync(join(primitivesDir, 'awaited'), { recursive: true });
  writeFileSync(
    join(primitivesDir, 'awaited', 'package.json'),
    '{ "type": "module" }\n'
  );
  writeFileSync(
    join(primitivesDir, 'awaited', 'index.ts'),
    "const type: string = await Promise.resolve('awaited');\nexport const awaitedPrimitive = { type, catalog: {}, schema: {}, renderers: {} };\n"
  );
  const registrationCall = `assertPackRegistrationComplete({ primitivesDir: ${JSON.stringify(relative(sdkConsumerDir, primitivesDir))}, registered: [{ type: 'demo' }, { type: 'awaited' }] })`;
  // Node strips TypeScript by default only from 22.18.
  const stripTypes = process.features.typescript
    ? []
    : ['--experimental-strip-types'];
  const testingBundle = join(
    packages.get(sdkName).dir,
    '.esm-check',
    'testing.node.mjs'
  );
  await bundleEsm(
    `${sdkName}/testing`,
    sdkConsumerDir,
    packages.get(sdkName).manifest,
    'node',
    testingBundle
  );
  execFileSync(
    process.execPath,
    [
      ...stripTypes,
      '--input-type=module',
      '--eval',
      `const { assertPackRegistrationComplete } = await import(${JSON.stringify(pathToFileURL(testingBundle).href)}); await ${registrationCall};`,
    ],
    { cwd: sdkConsumerDir, stdio: 'inherit' }
  );
  execFileSync(
    process.execPath,
    [
      ...stripTypes,
      '--input-type=module',
      '--eval',
      `const { assertPackRegistrationComplete } = await import('${sdkName}/testing'); await ${registrationCall};`,
    ],
    { cwd: sdkConsumerDir, stdio: 'inherit' }
  );
  execFileSync(
    process.execPath,
    [
      ...stripTypes,
      '--input-type=module',
      '--eval',
      `${requireHere} const { assertPackRegistrationComplete } = require('${sdkName}/testing'); await ${registrationCall};`,
    ],
    { cwd: sdkConsumerDir, stdio: 'inherit' }
  );
  // A primitive's own rejection reaches the caller, even one that is not an object.
  const throwingDir = join(tempDir, 'registration', 'throwing');
  mkdirSync(join(throwingDir, 'thrower'), { recursive: true });
  writeFileSync(join(throwingDir, 'thrower', 'index.ts'), 'throw null;\n');
  execFileSync(
    process.execPath,
    [
      ...stripTypes,
      '--input-type=module',
      '--eval',
      `${requireHere} const { assertPackRegistrationComplete } = require('${sdkName}/testing'); let rejection; try { await assertPackRegistrationComplete({ primitivesDir: ${JSON.stringify(relative(sdkConsumerDir, throwingDir))}, registered: [] }); } catch (error) { rejection = { error }; } if (!rejection) throw new Error('A primitive that throws null was loaded.'); if (rejection.error !== null) { console.error('A primitive that throws null rejected with', rejection.error); process.exit(1); }`,
    ],
    { cwd: sdkConsumerDir, stdio: 'inherit' }
  );
  console.log(
    `${sdkName}: packed assertPackRegistrationComplete loaded primitives through an ESM bundle, a native import and require, and passed on a primitive's thrown null.`
  );
} finally {
  rmSync(tempDir, { force: true, recursive: true });
}
