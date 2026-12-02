/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

const RUN = fileURLToPath(new URL('../cli/run.cjs', import.meta.url));
const { compare, discoveryBudget, installedCopies, swapper, workloadRoots } =
  createRequire(import.meta.url)('../cli/compare.cjs') as {
    compare: (
      args: string[],
      deps: Record<string, unknown>,
      state?: { passes?: number }
    ) => Promise<unknown>;
    discoveryBudget: (
      installed: string[],
      state?: { stagingHistory?: string[]; revisits?: number; passes?: number }
    ) => { stagingHistory: string[]; revisits: number; passes: number };
    installedCopies: (
      roots: { dir: string; names: string[] }[],
      name: string
    ) => string[];
    workloadRoots: (
      plans: {
        suiteName: string;
        picked: { spec: Record<string, unknown> }[];
      }[],
      engines: never[],
      PACKAGE: string,
      REPO: string,
      target: string
    ) => Promise<{ dir: string; names: string[] }[]>;
    swapper: (
      installed: string[],
      other: string
    ) => Promise<{ use: (side: 'a' | 'b') => void; restore: () => void }>;
  };

// Inside this package, so the runtime and SDK resolve from the configs as they do for a pack.
const cache = join(
  dirname(fileURLToPath(import.meta.url)),
  '../node_modules/.cache'
);
mkdirSync(cache, { recursive: true });
const root = mkdtempSync(join(cache, 'compare-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const write = (file: string, content: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};

/** A package that appends `<label> <what fixture-dep exports>` to `$FIXTURE_LOG` when loaded. */
const fixture = (
  dir: string,
  version: string,
  { label = version, main = 'index.js', body = '' } = {}
) => {
  write(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'fixture-pkg', version, main })
  );
  write(
    join(dir, main),
    `const fixtureDependency = require('fixture-dep'); if (process.env.ISOMER_BENCH_AUDIT !== '1') require('node:fs').appendFileSync(process.env.FIXTURE_LOG, ${JSON.stringify(label)} + ' ' + fixtureDependency + '\\n');\n${body}`
  );
};

const dependency = (dir: string, value: string) => {
  write(
    join(dir, 'node_modules/fixture-dep/package.json'),
    '{"name":"fixture-dep","version":"1.0.0"}'
  );
  write(
    join(dir, 'node_modules/fixture-dep/index.js'),
    `module.exports = ${JSON.stringify(value)};`
  );
};

let at = 0;
/** A pack config whose dir has `fixture-pkg` 1.0.0 installed, with a dependency nested in it. */
const installed = (entries = ['fixture-pkg'], extra: object = {}) => {
  at += 1;
  const dir = join(root, `pack-${at}`);
  const pkg = join(dir, 'node_modules/fixture-pkg');
  fixture(pkg, '1.0.0');
  dependency(pkg, 'installed-dep');
  const config = join(dir, 'isomer-bench.config.cjs');
  write(
    config,
    `module.exports = ${JSON.stringify({ name: `pack-${at}`, entries, ...extra })};`
  );
  return { dir, pkg, config };
};

/** Another build of `fixture-pkg`, with a `node_modules` of its own that staging must leave out. */
const build = (name: string, options: Parameters<typeof fixture>[2] = {}) => {
  const dir = join(root, name);
  fixture(dir, '2.0.0', options);
  dependency(dir, 'own-dep');
  return dir;
};

const tmp = () => mkdtempSync(join(root, 'tmp-'));

const bench = (env: Record<string, string>, ...args: string[]) =>
  spawnSync(process.execPath, [RUN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, FIXTURE_LOG: log, ...env },
  });

const cycleBench = (...args: string[]) =>
  spawnSync(process.execPath, [RUN, ...args], {
    encoding: 'utf8',
    timeout: 10_000,
    env: { ...process.env, FIXTURE_LOG: log },
  });

const leftovers = (pkg: string) =>
  readdirSync(dirname(pkg)).filter((each) => each.includes('.isomer-bench-'));

const versionOf = (pkg: string) =>
  (
    JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')) as {
      version: string;
    }
  ).version;

let log: string;
beforeEach(() => {
  log = join(tmp(), 'log');
  writeFileSync(log, '');
});
const loaded = () => readFileSync(log, 'utf8').trim().split('\n').sort();

const ready = async (
  child: ReturnType<typeof spawn>,
  file: string,
  line: string
) => {
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk);
  });
  let timer: ReturnType<typeof setTimeout>;
  let poll: ReturnType<typeof setInterval>;
  let early: () => void;
  try {
    await new Promise<void>((resolve, reject) => {
      early = () =>
        reject(new Error(`child exited before readiness: ${stderr}`));
      child.once('close', early);
      timer = setTimeout(
        () => reject(new Error(`readiness timed out: ${stderr}`)),
        10_000
      );
      poll = setInterval(() => {
        if (readFileSync(file, 'utf8').includes(line)) {
          resolve();
        }
      }, 20);
    });
  } finally {
    clearTimeout(timer!);
    clearInterval(poll!);
    child.off('close', early!);
  }
};

describe('bench compare with two builds', () => {
  it('diagnoses a child that exits before readiness', async () => {
    const child = spawn(
      process.execPath,
      ['-e', "console.error('early failure'); process.exit(2);"],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
    const exited = new Promise((resolve) => child.once('exit', resolve));
    try {
      await expect(ready(child, log, 'never written')).rejects.toThrow(
        'early failure'
      );
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      await exited;
    }
  });

  it('alternates which side runs first across two rounds', () => {
    const { config, pkg } = installed();
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '2',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-rounds')}`
    );
    expect(status, stderr).toBe(0);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      '1.0.0 installed-dep',
      '2.0.0 installed-dep',
      '2.0.0 installed-dep',
      '1.0.0 installed-dep',
    ]);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('finds a different target version behind a target’s dependency', () => {
    const { pkg, config } = installed();
    const helper = join(pkg, 'node_modules/helper');
    write(
      join(pkg, 'package.json'),
      '{"name":"fixture-pkg","version":"1.0.0","main":"index.js","dependencies":{"helper":"*"}}'
    );
    write(join(pkg, 'index.js'), "require('helper');");
    write(
      join(helper, 'package.json'),
      '{"name":"helper","main":"index.js","dependencies":{"fixture-pkg":"*"}}'
    );
    write(join(helper, 'index.js'), "require('fixture-pkg');");
    const nested = join(helper, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    dependency(nested, 'installed-dep');
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-target-chain')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('the suites load different versions');
    expect(stderr).toContain('0.5.0 at');
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('0.5.0');
    expect(loaded()).toEqual(['']);
  });

  it('discovers dependencies reached through a mapped sibling workspace', () => {
    const entry = './src/index.ts';
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'isomer-mapped-')));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const pkg = join(dir, 'node_modules/fixture-pkg');
    const config = join(dir, 'isomer-bench.config.cjs');
    write(
      config,
      "module.exports = { name: 'mapped', entries: ['./src/index.ts'], build: 'source' };"
    );
    fixture(pkg, '1.5.0');
    const sibling = join(tmp(), 'sibling');
    write(
      join(sibling, 'package.json'),
      '{"name":"sibling","dependencies":{"fixture-pkg":"*"}}'
    );
    write(
      join(sibling, 'index.ts'),
      "import 'fixture-pkg'; export const value = 1;"
    );
    const nested = join(sibling, 'node_modules/fixture-pkg');
    fixture(nested, '1.0.0');
    dependency(nested, 'installed-dep');
    write(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@mapped/sibling': [join(sibling, 'index.ts')] },
        },
      })
    );
    write(join(dir, entry), "export { value } from '@mapped/sibling';");
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      entry,
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-sibling')}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.5.0');
    expect(versionOf(nested)).toBe('1.0.0');
  }, 60_000);

  it.each(['1.0.0', '1.5.0'])(
    'discovers target copies behind a side-b alias at version %s',
    (version) => {
      const { dir, config, pkg } = installed(['adapter']);
      for (const name of ['adapter', 'other-adapter']) {
        const adapter = join(dir, 'node_modules', name);
        write(
          join(adapter, 'package.json'),
          JSON.stringify({
            name,
            main: 'index.js',
            dependencies: { 'fixture-pkg': '*' },
          })
        );
        write(join(adapter, 'index.js'), "require('fixture-pkg');");
      }
      const nested = join(
        dir,
        'node_modules/other-adapter/node_modules/fixture-pkg'
      );
      fixture(nested, version);
      dependency(nested, 'installed-dep');
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'adapter',
        '--config',
        config,
        '--alias',
        'adapter=other-adapter',
        '--swap',
        `fixture-pkg=${build(`b-alias-target-${at}`)}`
      );
      if (version === '1.0.0') {
        expect(status, stderr).toBe(0);
        expect(loaded()).toEqual([
          '1.0.0 installed-dep',
          '2.0.0 installed-dep',
        ]);
      } else {
        expect(status).toBe(1);
        expect(stderr).toContain('different versions');
        expect(loaded()).toEqual(['']);
      }
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe(version);
    },
    60_000
  );

  it('reads a preparation plan larger than a Linux argument from a file', () => {
    const plan = Array.from({ length: 300 }, (_, index) => ({
      name: `${index}-${'entry'.repeat(150)}`,
      about: '',
      spec: { base: root, load: [] },
    }));
    const json = JSON.stringify(plan);
    expect(Buffer.byteLength(json)).toBeGreaterThan(128 * 1024);
    const file = join(tmp(), 'plan.json');
    write(file, json);
    const result = spawnSync(
      process.execPath,
      [join(dirname(RUN), 'prepare.cjs'), 'load', file],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
        maxBuffer: 4 * 1024 * 1024,
      }
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.output[3] ?? 'null')).toEqual(plan);
  }, 60_000);

  it.each(['jsx', 'mts', 'cts'])(
    'preserves the candidate .%s loader in size discovery',
    (extension) => {
      const { config } = installed(['fixture-pkg'], {
        nodeOnly: ['fixture-pkg'],
      });
      const candidate = build(`b-loader-${extension}`);
      write(
        join(candidate, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '2.0.0',
          main: `entry.${extension}`,
        })
      );
      write(
        join(candidate, `entry.${extension}`),
        extension === 'jsx'
          ? 'export const value = <div>chart</div>;'
          : 'export const value: number = 1;'
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'size',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
    },
    60_000
  );

  it.each(['load', 'size'])(
    'discovers an extracted candidate through real paths for %s',
    (suite) => {
      const { config, pkg } = installed(['fixture-pkg'], {
        nodeOnly: ['fixture-pkg'],
      });
      const candidate = build(`b-extracted-${suite}`);
      const archive = join(tmp(), 'candidate.tgz');
      const contents = join(tmp(), 'package');
      cpSync(candidate, contents, { recursive: true });
      execFileSync('tar', [
        '-czf',
        archive,
        '-C',
        dirname(contents),
        'package',
      ]);
      const { status, stderr } = bench(
        {},
        'compare',
        suite,
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        ...(suite === 'load' ? ['--alias', 'fixture-dep=fixture-dep'] : []),
        '--swap',
        `fixture-pkg=${archive}`
      );
      expect(status, stderr).toBe(0);
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it('uses private imports and newly added peer externals from the candidate manifest', () => {
    const { config } = installed(['fixture-pkg'], {
      nodeOnly: ['fixture-pkg'],
    });
    const candidate = build('b-private-imports');
    write(
      join(candidate, 'package.json'),
      JSON.stringify({
        name: 'fixture-pkg',
        version: '2.0.0',
        main: 'index.js',
        imports: { '#value': './value.js' },
        peerDependencies: { 'missing-peer': '*' },
      })
    );
    write(
      join(candidate, 'index.js'),
      "exports.value = require('#value'); require('missing-peer/sub');"
    );
    write(join(candidate, 'value.js'), 'module.exports = 1;');
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
  }, 60_000);

  it('does not compare an installed package shadowed by a size path mapping', () => {
    const dir = realpathSync(
      mkdtempSync(join(tmpdir(), 'isomer-size-shadow-'))
    );
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    fixture(join(dir, 'node_modules/fixture-pkg'), '1.0.0');
    write(join(dir, 'package.json'), '{"name":"shadow-source"}');
    write(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { 'fixture-pkg': ['./local.ts'] },
        },
      })
    );
    write(join(dir, 'index.ts'), "export { value } from 'fixture-pkg';");
    write(join(dir, 'local.ts'), 'export const value = 1;');
    const config = join(dir, 'isomer-bench.config.cjs');
    write(
      config,
      "module.exports = {name:'shadow', entries:['./index.ts'], nodeOnly:['./index.ts']};"
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      './index.ts',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-shadow')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('not installed for any config');
  }, 60_000);

  it.each(['0.5.0', '1.0.0'])(
    'checks actual createRequire loads behind an alias at version %s',
    (version) => {
      const { pkg, config } = installed();
      const adapter = join(pkg, 'node_modules/adapter');
      write(
        join(adapter, 'package.json'),
        '{"name":"adapter","main":"index.cjs","dependencies":{"fixture-pkg":"*"}}'
      );
      write(
        join(adapter, 'index.cjs'),
        "require('node:module').createRequire(__filename)('fixture-pkg');"
      );
      const nested = join(adapter, 'node_modules/fixture-pkg');
      fixture(nested, version);
      dependency(nested, 'nested-dep');
      const candidate = build('b-create-require', {
        body: "require('alias-only');",
      });
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--alias',
        'alias-only=adapter',
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(version === '1.0.0' ? 0 : 1);
      if (version !== '1.0.0') {
        expect(stderr).toContain('different versions');
        expect(stderr).toContain(nested);
      }
      expect(versionOf(nested)).toBe(version);
      if (version === '1.0.0') {
        expect(loaded()).toContain('2.0.0 nested-dep');
      }
    },
    60_000
  );

  it.each(['load', 'size'])(
    'resolves private imports from the installed dependency tree for %s',
    (suite) => {
      const { dir, config } = installed(['fixture-pkg'], {
        nodeOnly: ['fixture-pkg'],
      });
      const helper = join(dir, 'node_modules/helper');
      write(
        join(helper, 'package.json'),
        '{"name":"helper","main":"index.cjs"}'
      );
      write(join(helper, 'index.cjs'), 'module.exports = 1;');
      const candidate = build(`b-private-bare-${suite}`, {
        body: "require('#internal');",
      });
      write(
        join(candidate, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '2.0.0',
          main: 'index.js',
          imports: { '#internal': './internal.cjs', '#helper': 'helper' },
        })
      );
      write(join(candidate, 'internal.cjs'), "require('#helper');");
      const { status, stderr } = bench(
        {},
        'compare',
        suite,
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
    },
    60_000
  );

  it('detects nested target copies reached through Node private imports', () => {
    const { dir, config } = installed();
    const helper = join(dir, 'node_modules/helper');
    write(join(helper, 'package.json'), '{"name":"helper","main":"index.cjs"}');
    write(join(helper, 'index.cjs'), "require('fixture-pkg');");
    const nested = join(helper, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    const candidate = build('b-node-private-nested', {
      body: "require('#helper');",
    });
    write(
      join(candidate, 'package.json'),
      JSON.stringify({
        name: 'fixture-pkg',
        version: '2.0.0',
        main: 'index.js',
        imports: { '#helper': 'helper' },
      })
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('different versions');
    expect(stderr).toContain(nested);
  }, 60_000);

  it('ignores dependencies used only by an unselected alias entry', () => {
    const { dir, config } = installed();
    const adapter = join(dir, 'node_modules/adapter');
    write(
      join(adapter, 'package.json'),
      '{"name":"adapter","main":"index.js","dependencies":{"fixture-pkg":"*"}}'
    );
    write(
      join(adapter, 'index.js'),
      "module.exports = require('fixture-pkg');"
    );
    write(join(adapter, 'safe.js'), 'module.exports = 1;');
    const nested = join(adapter, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    const candidate = build('b-alias-subpath', {
      body: "require('alias-only');",
    });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--alias',
      'alias-only=adapter/safe',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(versionOf(nested)).toBe('0.5.0');
  }, 60_000);

  it('uses the size runner’s peer rule for an import-only candidate', () => {
    const { dir, config } = installed(['fixture-pkg'], {
      nodeOnly: ['fixture-pkg'],
    });
    const helper = join(dir, 'node_modules/helper');
    write(join(helper, 'package.json'), '{"name":"helper","main":"index.mjs"}');
    write(
      join(helper, 'index.mjs'),
      "import 'fixture-pkg'; export const helper = 1;"
    );
    const nested = join(helper, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    const candidate = build('b-import-only-peers');
    write(
      join(candidate, 'package.json'),
      JSON.stringify({
        name: 'fixture-pkg',
        version: '2.0.0',
        exports: { import: './index.mjs' },
        peerDependencies: { helper: '*' },
      })
    );
    write(
      join(candidate, 'index.mjs'),
      "import 'helper'; export const value = 1;"
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('different versions');
    expect(stderr).toContain(nested);
  }, 60_000);

  it('allows Node dynamic imports with top-level await', () => {
    const { config } = installed();
    const candidate = build('b-top-level-await', {
      body: "import('./async.mjs');",
    });
    write(
      join(candidate, 'async.mjs'),
      'await Promise.resolve(); export const value = 1;'
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
  }, 60_000);

  it.each(['load', 'size'])(
    'uses the nearest private-import scope for %s',
    (suite) => {
      const { config } = installed(['fixture-pkg'], {
        nodeOnly: ['fixture-pkg'],
      });
      const candidate = build(`b-nested-scope-${suite}`, {
        main: 'dist/index.cjs',
        body: "require('#value');",
      });
      write(
        join(candidate, 'dist/package.json'),
        '{"type":"commonjs","imports":{"#value":"./value.cjs"}}'
      );
      write(join(candidate, 'dist/value.cjs'), 'module.exports = 1;');
      const { status, stderr } = bench(
        {},
        'compare',
        suite,
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
    },
    60_000
  );

  it('uses esbuild’s module condition for private imports', () => {
    const { dir, config } = installed(['fixture-pkg'], {
      nodeOnly: ['fixture-pkg'],
    });
    const helper = join(dir, 'node_modules/helper');
    write(join(helper, 'package.json'), '{"name":"helper","main":"index.js"}');
    write(join(helper, 'index.js'), "require('fixture-pkg');");
    const nested = join(helper, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    dependency(nested, 'nested-dep');
    const candidate = build('b-module-condition', {
      body: "require('#route');",
    });
    write(
      join(candidate, 'package.json'),
      JSON.stringify({
        name: 'fixture-pkg',
        version: '2.0.0',
        main: 'index.js',
        imports: {
          '#route': { module: './module.cjs', default: './default.cjs' },
        },
      })
    );
    write(join(candidate, 'module.cjs'), "require('helper');");
    write(join(candidate, 'default.cjs'), 'module.exports = 1;');
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('different versions');
    expect(stderr).toContain(nested);
  }, 60_000);

  it('lets Node handle a caught optional private import', () => {
    const { config } = installed();
    const candidate = build('b-optional-private', {
      body: "try { require('#optional'); } catch {}",
    });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
  }, 60_000);

  it('loads a native dependency through a candidate private import', () => {
    const req = createRequire(
      createRequire(import.meta.url).resolve('@elastic/isomer-image-takumi')
    );
    req(req.resolve('@takumi-rs/core'));
    const native = Object.keys(req.cache).find(
      (file) => file.endsWith('.node') && file.includes('takumi')
    );
    if (native === undefined) {
      throw new Error('Takumi native binding not loaded');
    }
    const { dir, config } = installed();
    const addon = join(dir, 'node_modules/native-addon');
    write(
      join(addon, 'package.json'),
      '{"name":"native-addon","main":"index.node"}'
    );
    symlinkSync(native, join(addon, 'index.node'), 'file');
    const candidate = build('b-private-native', {
      body: "require('#native');",
    });
    write(
      join(candidate, 'package.json'),
      JSON.stringify({
        name: 'fixture-pkg',
        version: '2.0.0',
        main: 'index.js',
        imports: { '#native': 'native-addon' },
      })
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
  }, 60_000);

  it.each(['relative', 'package-alias'])(
    'preserves candidate peers through a %s symlink entry',
    (kind) => {
      const entry = kind === 'relative' ? './linked/index.js' : 'fixture-alias';
      const { dir, config, pkg } = installed([entry], { nodeOnly: [entry] });
      const link =
        kind === 'relative'
          ? join(dir, 'linked')
          : join(dir, 'node_modules/fixture-alias');
      symlinkSync(pkg, link, 'dir');
      const candidate = build(`b-peer-symlink-${kind}`);
      write(
        join(candidate, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '2.0.0',
          main: 'index.js',
          peerDependencies: { 'missing-peer': '*' },
        })
      );
      write(
        join(candidate, 'index.js'),
        "require('missing-peer/sub'); exports.value = 1;"
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'size',
        '--scenarios',
        entry,
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it('bootstraps a dynamic-only aliased target after an old-API failure', () => {
    const { dir, config } = installed(['adapter']);
    write(
      join(dir, 'node_modules/adapter/package.json'),
      '{"name":"adapter","main":"index.js"}'
    );
    write(join(dir, 'node_modules/adapter/index.js'), 'module.exports = 1;');
    const other = join(dir, 'node_modules/other-adapter');
    write(
      join(other, 'package.json'),
      '{"name":"other-adapter","main":"index.js"}'
    );
    write(
      join(other, 'index.js'),
      "require('node:module').createRequire(__filename)('fixture-pkg').newApi();"
    );
    const nested = join(other, 'node_modules/fixture-pkg');
    fixture(nested, '1.0.0');
    dependency(nested, 'nested-dep');
    const candidate = build('b-dynamic-only', {
      body: 'exports.newApi = () => 2;',
    });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'adapter',
      '--config',
      config,
      '--alias',
      'adapter=other-adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toContain('2.0.0 nested-dep');
    expect(versionOf(nested)).toBe('1.0.0');
  }, 60_000);

  it.each(['0.5.0', '1.0.0'])(
    'audits computed native ESM imports at version %s',
    (version) => {
      const { dir, config, pkg } = installed(['adapter']);
      const esm = (path: string, value: string) => {
        write(
          join(path, 'package.json'),
          JSON.stringify({
            name: 'fixture-pkg',
            version: value,
            type: 'module',
            exports: './index.mjs',
          })
        );
        write(join(path, 'index.mjs'), "export const label = 'installed';");
      };
      esm(pkg, '1.0.0');
      write(
        join(dir, 'node_modules/adapter/package.json'),
        '{"name":"adapter","main":"index.js"}'
      );
      write(
        join(dir, 'node_modules/adapter/index.js'),
        "module.exports = import('fixture-pkg');"
      );
      const other = join(dir, 'node_modules/other-adapter');
      write(
        join(other, 'package.json'),
        '{"name":"other-adapter","main":"index.js"}'
      );
      write(
        join(other, 'index.js'),
        "const name = ['fixture', 'pkg'].join('-'); module.exports = import(name);"
      );
      const nested = join(other, 'node_modules/fixture-pkg');
      esm(nested, version);
      const candidate = build(`b-computed-esm-${version}`);
      write(
        join(candidate, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '2.0.0',
          type: 'module',
          exports: './index.mjs',
        })
      );
      write(
        join(candidate, 'index.mjs'),
        "import {appendFileSync} from 'node:fs'; if (!process.env.ISOMER_BENCH_AUDIT) appendFileSync(process.env.FIXTURE_LOG, 'esm-candidate'); export const label = 'candidate';"
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'adapter',
        '--config',
        config,
        '--alias',
        'adapter=other-adapter',
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(version === '1.0.0' ? 0 : 1);
      if (version === '1.0.0') {
        expect(readFileSync(log, 'utf8')).toContain('esm-candidate');
      } else {
        expect(stderr).toContain('different versions');
      }
      expect(versionOf(nested)).toBe(version);
    },
    60_000
  );

  it('audits preparation-only loads even when preparation fails on the old API', () => {
    const dir = tmp();
    const scoped = createRequire(join(dir, 'noop.cjs'));
    const adapter = join(dir, 'node_modules/adapter');
    write(
      join(adapter, 'package.json'),
      '{"name":"adapter","main":"index.js"}'
    );
    write(join(adapter, 'index.js'), "exports.label = 'baseline';");
    const other = join(dir, 'node_modules/other-adapter');
    write(
      join(other, 'package.json'),
      '{"name":"other-adapter","main":"index.js"}'
    );
    write(
      join(other, 'index.js'),
      "module.exports = require('node:module').createRequire(__filename)('fixture-pkg');"
    );
    const nested = join(other, 'node_modules/fixture-pkg');
    fixture(nested, '1.0.0', { body: "exports.label = 'installed';" });
    dependency(nested, 'nested-dep');
    const candidate = build('b-preparation-only', {
      body: "exports.label = 'candidate'; exports.newApi = () => 2;",
    });
    const prepared = join(dir, 'prepared.log');
    const preload = join(dir, 'prepare-hook.cjs');
    write(
      preload,
      `const Module = require('node:module');
const original = Module._load;
Module._load = function(request, ...rest) {
  if (request.endsWith('isomer-bench.config.cjs')) return {name:'audit',entries:['fs']};
  if (request === './suites/takumi.cjs' && rest[0]?.filename.endsWith('/prepare.cjs')) return {prepare: async (picked) => {
    const adapter = Module.createRequire(${JSON.stringify(join(dir, 'noop.cjs'))})('adapter');
    if (adapter.label !== 'baseline') adapter.newApi();
    require('node:fs').appendFileSync(${JSON.stringify(prepared)}, adapter.label + '\\n');
    return picked;
  }};
  return original.call(this, request, ...rest);
};`
    );
    expect(scoped.resolve('adapter')).toBe(join(adapter, 'index.js'));
    const { status, stderr } = bench(
      { NODE_OPTIONS: `--require=${preload}` },
      'compare',
      'takumi',
      '--runs',
      '1',
      '--scenarios',
      'backend',
      '--alias',
      'adapter=other-adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(readFileSync(prepared, 'utf8').trim().split('\n').slice(-2)).toEqual(
      ['baseline', 'candidate']
    );
    expect(versionOf(nested)).toBe('1.0.0');
  }, 120_000);

  it.each([
    'require',
    'import',
    'import-json',
    'import-text',
    'import-directory',
    'absolute',
    'legacy',
    'logged-exit',
    'logged-message',
    'logged-prefix',
    'logged-cause',
    'logged-cause-absolute',
    'logged-write',
    'logged-utf8',
    'logged-fd2',
    'logged-cleanup',
    'logged-cleanup-error',
    'logged-nested',
    'logged-json',
    'logged-warn',
    'logged-warn-message',
    'logged-warn-json',
    'logged-warn-context',
    'logged-unrelated-warn',
    'logged-cleanup-lookup',
    'logged-cleanup-lookup-same',
    'logged-cleanup-error-lookup',
    'logged-cleanup-error-lookup-same',
  ])(
    'discovers a second copy through a candidate-only export via %s',
    (kind) => {
      const { dir, config, pkg } = installed(['adapter']);
      write(
        join(pkg, 'package.json'),
        '{"name":"fixture-pkg","version":"1.0.0","exports":{".":"./index.js"}}'
      );
      write(
        join(dir, 'node_modules/adapter/package.json'),
        '{"name":"adapter","main":"index.js"}'
      );
      write(
        join(dir, 'node_modules/adapter/index.js'),
        "require('fixture-pkg');"
      );
      const other = join(
        dir,
        kind === 'logged-utf8'
          ? 'node_modules/other-adaptér'
          : 'node_modules/other-adapter'
      );
      write(
        join(other, 'package.json'),
        '{"name":"other-adapter","main":"index.js"}'
      );
      const reporters: Record<string, string> = {
        'logged-message': 'console.error(error.message);',
        'logged-prefix': "console.error('Load failed:',error);",
        'logged-cause':
          "console.error(new Error('Load failed',{cause:error}));",
        'logged-cause-absolute':
          "console.error(new Error('Load failed',{cause:error}));",
        'logged-write': "process.stderr.write(error.message+'\\n');",
        'logged-fd2': "require('node:fs').writeSync(2,error.message+'\\n');",
        'logged-utf8':
          "const bytes=Buffer.from(error.message+'\\n');const at=bytes.indexOf(Buffer.from('é'));if(at<0)throw Error('unicode fixture missing');process.stderr.write(bytes.subarray(0,at+1));process.stderr.write(bytes.subarray(at+1));",
        'logged-cleanup':
          "console.error(error);console.warn('cleanup complete');",
        'logged-cleanup-error':
          "console.error(error);console.warn(new Error('cleanup warning'));",
        'logged-nested':
          "const prefix={[require('node:util').inspect.custom](){console.warn('formatter warning');return 'Load failed:';}};console.error(prefix,error);",
        'logged-cleanup-error-lookup':
          "console.error(error);require('./cleanup/probe.cjs');",
        'logged-cleanup-error-lookup-same':
          "console.error(error);require('./cleanup/probe.cjs');",
        'logged-cleanup-lookup':
          "console.error(error);require('./cleanup/probe.cjs');",
        'logged-cleanup-lookup-same':
          "console.error(error);require('./cleanup/probe.cjs');",
        'logged-warn-context':
          "console.warn('Could not load the chart backend ('+error.message+')');",
        'logged-unrelated-warn':
          "console.error('unrelated diagnostic');console.warn(error);",
        'logged-json': "console.error('%j',error);",
        'logged-warn': 'console.warn(error);',
        'logged-warn-message': 'console.warn(error.message);',
        'logged-warn-json': "console.warn('%j',error);",
      };
      const report = reporters[kind] ?? 'console.error(error);';
      write(
        join(other, 'index.js'),
        kind.startsWith('logged-')
          ? `try {require(${JSON.stringify(kind === 'logged-cause-absolute' ? './node_modules/fixture-pkg/dist/new.js' : 'fixture-pkg/new')});} catch(error) {${report}process.exitCode=1;}`
          : kind === 'legacy'
            ? "require('legacy-entry');"
            : kind !== 'import' && !kind.startsWith('import-')
              ? "require('fixture-pkg');"
              : "module.exports=import('fixture-pkg/new');"
      );
      if (kind.startsWith('logged-')) {
        const optional = join(other, 'optional');
        const unused = join(optional, 'node_modules/fixture-pkg');
        fixture(unused, '0.5.0');
        write(
          join(unused, 'package.json'),
          '{"name":"fixture-pkg","version":"0.5.0","exports":{".":"./index.js"}}'
        );
        write(
          join(optional, 'probe.cjs'),
          `try {require.resolve('fixture-pkg/optional');} catch(error) {console.${['logged-fd2', 'logged-utf8'].includes(kind) ? 'warn' : 'error'}(error);}`
        );
        const entry = join(other, 'index.js');
        write(
          entry,
          `require('./optional/probe.cjs');\n${readFileSync(entry, 'utf8')}`
        );
      }
      if (
        kind.startsWith('logged-cleanup-lookup') ||
        kind.startsWith('logged-cleanup-error-lookup')
      ) {
        const cleanup = join(other, 'cleanup');
        const unused = join(cleanup, 'node_modules/fixture-pkg');
        const version = kind.endsWith('-same') ? '1.0.0' : '0.5.0';
        fixture(unused, version);
        write(
          join(unused, 'package.json'),
          JSON.stringify({
            name: 'fixture-pkg',
            version,
            exports: { '.': './index.js' },
          })
        );
        write(
          join(cleanup, 'probe.cjs'),
          `try {require.resolve('fixture-pkg/cleanup');} catch(error) {console.${kind.startsWith('logged-cleanup-error') ? 'error' : 'warn'}(error);}`
        );
      }
      if (kind === 'logged-cleanup-error-lookup-same') {
        const entry = join(other, 'index.js');
        write(
          entry,
          `${readFileSync(entry, 'utf8')}\nif(!process.env.ISOMER_BENCH_AUDIT){const version=JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname,'cleanup/node_modules/fixture-pkg/package.json'),'utf8')).version;if(version!=='1.0.0')throw Error('unused cleanup copy remained staged during timing');}`
        );
      }
      const nested = join(other, 'node_modules/fixture-pkg');
      fixture(nested, '1.0.0');
      dependency(nested, 'nested-dep');
      write(
        join(nested, 'package.json'),
        '{"name":"fixture-pkg","version":"1.0.0","exports":{".":"./index.js"}}'
      );
      if (kind.startsWith('import-')) {
        const legacy =
          kind === 'import-json'
            ? 'legacy.json'
            : kind === 'import-text'
              ? 'legacy.txt'
              : 'legacy';
        write(
          join(nested, 'package.json'),
          JSON.stringify({
            name: 'fixture-pkg',
            version: '1.0.0',
            exports: { '.': './index.js', './new': `./${legacy}` },
          })
        );
        write(
          join(
            nested,
            kind === 'import-directory' ? 'legacy/index.js' : legacy
          ),
          kind === 'import-json' ? '{"legacy":true}' : 'module.exports={};'
        );
      }
      write(join(nested, 'dist/package.json'), '{"type":"commonjs"}');
      const candidate = build(`b-new-export-${kind}`);
      write(
        join(candidate, 'package.json'),
        '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js","./new":"./new.js"}}'
      );
      write(
        join(candidate, 'dist/new.js'),
        "module.exports = require('../index.js');"
      );
      write(
        join(candidate, 'new.js'),
        "module.exports = require('./index.js');"
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'adapter',
        '--config',
        config,
        '--alias',
        `adapter=${kind === 'logged-utf8' ? join(other, 'index.js') : 'other-adapter'}`,
        ...(kind !== 'import' &&
        !kind.startsWith('import-') &&
        !kind.startsWith('logged-')
          ? [
              '--alias',
              `${kind === 'legacy' ? 'legacy-entry' : 'fixture-pkg'}=${kind === 'absolute' ? join(nested, 'dist/new.js') : 'fixture-pkg/new'}`,
            ]
          : []),
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toContain('2.0.0 nested-dep');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it.each(
    ['package', 'relative', 'absolute', 'manual'].flatMap((kind) =>
      [false, true].map((linked) => ({ kind, linked }))
    )
  )(
    'keeps actual optional loads staged via $kind with a package symlink=$linked',
    ({ kind, linked }) => {
      const { dir, config, pkg } = installed(['adapter']);
      write(
        join(dir, 'node_modules/adapter/package.json'),
        '{"name":"adapter","main":"index.js"}'
      );
      write(
        join(dir, 'node_modules/adapter/index.js'),
        "require('fixture-pkg');"
      );
      const other = join(dir, 'node_modules/other-adapter');
      write(
        join(other, 'package.json'),
        '{"name":"other-adapter","main":"index.js"}'
      );
      write(
        join(other, 'index.js'),
        `try {module.exports=${kind === 'manual' ? "new(require('node:module').Module)().require" : 'require'}(${JSON.stringify(kind === 'package' ? 'fixture-pkg/new' : kind === 'relative' ? './node_modules/fixture-pkg/optional.cjs' : join(other, 'node_modules/fixture-pkg/optional.cjs'))});} catch {if(!process.env.ISOMER_BENCH_AUDIT)require('node:fs').appendFileSync(process.env.FIXTURE_LOG,'fallback\\n'); module.exports={};}`
      );
      const nested = join(other, 'node_modules/fixture-pkg');
      fixture(nested, '1.0.0');
      dependency(nested, 'nested-dep');
      write(
        join(nested, 'optional.cjs'),
        "module.exports=require('./index.js');"
      );
      write(
        join(nested, 'package.json'),
        '{"name":"fixture-pkg","version":"1.0.0","exports":{".":"./index.js","./new":"./optional.cjs"}}'
      );
      if (linked) {
        const stored = join(tmp(), 'stored-package');
        renameSync(nested, stored);
        symlinkSync(stored, nested, 'dir');
      }
      const candidate = build('b-removes-optional-export');
      write(
        join(candidate, 'package.json'),
        '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js"}}'
      );
      const { status, stderr } = cycleBench(
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'adapter',
        '--config',
        config,
        '--alias',
        'adapter=other-adapter',
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(readFileSync(log, 'utf8')).toContain('fallback');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it('attributes generated CommonJS files removed before probe exit', () => {
    const { pkg, config } = installed();
    const candidate = build('b-deleted-generation');
    for (const [dir, value] of [
      [pkg, 'installed'],
      [candidate, 'candidate'],
    ] as const) {
      write(
        join(dir, 'index.js'),
        `const fs=require('node:fs'),path=require('node:path');const file=path.join(__dirname,'generated.cjs');fs.writeFileSync(file,'module.exports='+JSON.stringify(${JSON.stringify(value)})+';');module.exports=require(file);fs.unlinkSync(file);if(!process.env.ISOMER_BENCH_AUDIT)fs.appendFileSync(process.env.FIXTURE_LOG,${JSON.stringify(value)}+'\\n');`
      );
    }
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(readFileSync(log, 'utf8')).toContain('candidate');
    expect(existsSync(join(pkg, 'generated.cjs'))).toBe(false);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('checks the overall discovery limit before preparing another pass', async () => {
    await expect(
      compare(
        ['size'],
        {
          helpers: () => {
            throw new Error('preflight started');
          },
        },
        { passes: 256 }
      )
    ).rejects.toThrow('256 passes');
  });

  it('caps overall discovery even when every staging set is new', () => {
    let state: ReturnType<typeof discoveryBudget> | undefined;
    for (let index = 0; index < 256; index++) {
      state = discoveryBudget([`/fresh-copy-${index}`], state);
    }
    expect(state?.revisits).toBe(0);
    expect(() => discoveryBudget(['/fresh-copy-256'], state)).toThrow(
      '256 passes'
    );
  });

  it('restores fresh cache copies when overall discovery reaches its limit', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    write(
      join(dir, 'index.js'),
      "const fs=require('node:fs'),path=require('node:path');const copy=fs.mkdtempSync(path.join(__dirname,'fresh-'));fs.writeFileSync(path.join(copy,'package.json'),JSON.stringify({name:'fixture-pkg',version:'1.0.0'}));fs.writeFileSync(path.join(copy,'index.js'),'module.exports={};');module.exports=require(copy);"
    );
    const preload = join(tmp(), 'near-limit.cjs');
    write(
      preload,
      "const Module=require('node:module');const original=Module._load;Module._load=function(request,...rest){const loaded=original.call(this,request,...rest);if(request==='./compare.cjs'&&rest[0]?.filename.endsWith('/run.cjs'))return {...loaded,compare:(args,deps)=>loaded.compare(args,deps,{passes:254})};return loaded;};"
    );
    const { status, stderr } = spawnSync(
      process.execPath,
      [
        RUN,
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build('b-fresh-cache-limit')}`,
      ],
      {
        encoding: 'utf8',
        timeout: 25_000,
        env: {
          ...process.env,
          NODE_OPTIONS: `--require=${preload}`,
          FIXTURE_LOG: log,
        },
      }
    );
    expect(status, stderr).toBe(1);
    expect(stderr).toContain('256 passes');
    const copies = readdirSync(dir)
      .filter((name) => name.startsWith('fresh-'))
      .map((name) => join(dir, name));
    expect(copies).toHaveLength(2);
    for (const copy of copies) {
      expect(versionOf(copy)).toBe('1.0.0');
      expect(leftovers(copy)).toEqual([]);
    }
    expect(readFileSync(log, 'utf8')).toBe('');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('allows more than 32 steadily discovered copies without consuming the revisit budget', () => {
    let state: ReturnType<typeof discoveryBudget> | undefined;
    const copies: string[] = [];
    for (let index = 0; index < 40; index++) {
      copies.push(`/copy-${index}`);
      state = discoveryBudget(copies, state);
      expect(state.revisits).toBe(0);
    }
    for (let index = 1; index < 32; index++) {
      state = discoveryBudget(copies, state);
      expect(state.revisits).toBe(index);
    }
    expect(() => discoveryBudget(copies, state)).toThrow(
      '32 revisited staging sets'
    );
  });

  it('counts a new issuer match as progress on a repeated staging set that needs a restart', () => {
    const { dir, pkg, config } = installed(['adapter']);
    write(
      join(dir, 'node_modules/adapter/package.json'),
      '{"name":"adapter","main":"index.js"}'
    );
    write(
      join(dir, 'node_modules/adapter/index.js'),
      "require('fixture-pkg');"
    );
    const other = join(dir, 'node_modules/other-adapter');
    write(
      join(other, 'package.json'),
      '{"name":"other-adapter","main":"index.js"}'
    );
    write(join(other, 'index.js'), "require('./consumer-b.cjs')();");
    for (const consumer of ['a', 'b']) {
      write(
        join(other, `consumer-${consumer}.cjs`),
        "module.exports=()=>{try{require('fixture-pkg/second');}catch{if(!process.env.ISOMER_BENCH_AUDIT)require('node:fs').appendFileSync(process.env.FIXTURE_LOG,'fallback\\n');}};"
      );
    }
    const nested = join(other, 'node_modules/fixture-pkg');
    fixture(nested, '1.0.0');
    dependency(nested, 'nested-dep');
    write(
      join(nested, 'package.json'),
      '{"name":"fixture-pkg","version":"1.0.0","exports":{"./second":"./index.js"}}'
    );
    const key = (consumer: string) =>
      JSON.stringify([
        nested,
        'fixture-pkg/second',
        join(other, `consumer-${consumer}.cjs`),
      ]);
    const confirmed = [pkg, nested].sort();
    const matchedRequests = [key('a')];
    const state = {
      discovered: [pkg],
      confirmed,
      rejected: [nested],
      requests: [key('a')],
      failedRequests: [key('b')],
      matchedRequests,
      history: [JSON.stringify([[pkg], confirmed, matchedRequests, [nested]])],
    };
    const preload = join(tmp(), 'seed-history.cjs');
    write(
      preload,
      `const Module=require('node:module');const original=Module._load;Module._load=function(request,...rest){const loaded=original.call(this,request,...rest);if(request==='./compare.cjs'&&rest[0]?.filename.endsWith('/run.cjs'))return {...loaded,compare:(args,deps)=>loaded.compare(args,deps,${JSON.stringify(state)})};return loaded;};`
    );
    const candidate = build('b-distinct-issuer-progress');
    write(
      join(candidate, 'package.json'),
      '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js"}}'
    );
    const { status, stderr } = bench(
      { NODE_OPTIONS: `--require=${preload}` },
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'adapter',
      '--config',
      config,
      '--alias',
      'adapter=other-adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(readFileSync(log, 'utf8')).toContain('fallback');
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('1.0.0');
  }, 60_000);

  it('bounds discovery when each staging cycle matches another optional subpath', () => {
    const { dir, config, pkg } = installed(['adapter']);
    write(
      join(dir, 'node_modules/adapter/package.json'),
      '{"name":"adapter","main":"index.js"}'
    );
    write(
      join(dir, 'node_modules/adapter/index.js'),
      "require('fixture-pkg');"
    );
    const other = join(dir, 'node_modules/other-adapter');
    const count = join(tmp(), 'count');
    write(
      join(other, 'package.json'),
      '{"name":"other-adapter","main":"index.js"}'
    );
    write(
      join(other, 'index.js'),
      `const fs=require('node:fs');const file=${JSON.stringify(count)};let count=fs.existsSync(file)?Number(fs.readFileSync(file,'utf8')):0;try{require.resolve('fixture-pkg/new');count++;fs.writeFileSync(file,String(count));}catch{}try{require('fixture-pkg/slot-'+count);}catch{}`
    );
    const nested = join(other, 'node_modules/fixture-pkg');
    fixture(nested, '1.0.0');
    dependency(nested, 'nested-dep');
    write(
      join(nested, 'package.json'),
      '{"name":"fixture-pkg","version":"1.0.0","exports":{"./slot-*":"./index.js"}}'
    );
    const candidate = build('b-unbounded-new-subpaths');
    write(
      join(candidate, 'package.json'),
      '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js","./new":"./new.js"}}'
    );
    write(join(candidate, 'new.js'), 'module.exports={};');
    const { status, stderr } = spawnSync(
      process.execPath,
      [
        RUN,
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'adapter',
        '--config',
        config,
        '--alias',
        'adapter=other-adapter',
        '--swap',
        `fixture-pkg=${candidate}`,
      ],
      {
        encoding: 'utf8',
        timeout: 60_000,
        env: { ...process.env, FIXTURE_LOG: log },
      }
    );
    expect(status, stderr).toBe(1);
    expect(stderr).toContain(
      'did not stabilize after 32 revisited staging sets'
    );
    expect(Number(readFileSync(count, 'utf8'))).toBeGreaterThan(8);
    expect(readFileSync(log, 'utf8')).toBe('');
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('1.0.0');
  }, 90_000);

  it('coalesces identical successful cached requests in audit children', () => {
    const { pkg } = installed();
    const entry = join(pkg, 'index.js');
    const { status, stderr, output } = spawnSync(
      process.execPath,
      [
        '--require',
        join(dirname(RUN), 'audit.cjs'),
        '-e',
        `const module=new(require('node:module').Module)();for(let i=0;i<1000;i++)module.require(${JSON.stringify(entry)});`,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          ISOMER_BENCH_AUDIT: '1',
          ISOMER_BENCH_AUDIT_PID: '',
          ISOMER_BENCH_TARGET: 'fixture-pkg',
          FIXTURE_LOG: log,
        },
        stdio: ['ignore', 'pipe', 'pipe', 'ignore', 'pipe'],
      }
    );
    expect(status, stderr).toBe(0);
    const requests = String(output[4])
      .split('\n')
      .filter(Boolean)
      .map(
        (line) =>
          JSON.parse(line) as { loadedRequest?: string; issuer?: string }
      )
      .filter(({ loadedRequest }) => loadedRequest === entry);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.issuer).toBeUndefined();
  });

  it.each([false, true])(
    'allows newly matched optional requests with distinct issuers=%s',
    (distinct) => {
      const { dir, config, pkg } = installed(['adapter']);
      write(
        join(dir, 'node_modules/adapter/package.json'),
        '{"name":"adapter","main":"index.js"}'
      );
      write(
        join(dir, 'node_modules/adapter/index.js'),
        "require('fixture-pkg');"
      );
      const other = join(dir, 'node_modules/other-adapter');
      const count = join(tmp(), 'count');
      write(
        join(other, 'package.json'),
        '{"name":"other-adapter","main":"index.js"}'
      );
      write(
        join(other, 'index.js'),
        `const fs=require('node:fs');const file=${JSON.stringify(count)};const count=fs.existsSync(file)?Number(fs.readFileSync(file,'utf8'))+1:1;fs.writeFileSync(file,String(count));require('./consumer-'+(${distinct}&&count>=6?'b':'a')+'.cjs')(count===1||count===3?'fixture-pkg/first':'fixture-pkg/second');`
      );
      for (const consumer of ['a', 'b']) {
        write(
          join(other, `consumer-${consumer}.cjs`),
          "module.exports=(specifier)=>{try{require(specifier);}catch{if(!process.env.ISOMER_BENCH_AUDIT)require('node:fs').appendFileSync(process.env.FIXTURE_LOG,'fallback\\n');}};"
        );
      }
      const nested = join(other, 'node_modules/fixture-pkg');
      fixture(nested, '1.0.0');
      dependency(nested, 'nested-dep');
      write(
        join(nested, 'package.json'),
        '{"name":"fixture-pkg","version":"1.0.0","exports":{"./first":"./index.js","./second":"./index.js"}}'
      );
      const candidate = build('b-new-optional-progress');
      write(
        join(candidate, 'package.json'),
        '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js"}}'
      );
      const { status, stderr } = cycleBench(
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'adapter',
        '--config',
        config,
        '--alias',
        'adapter=other-adapter',
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(Number(readFileSync(count, 'utf8'))).toBeGreaterThanOrEqual(
        distinct ? 8 : 6
      );
      expect(readFileSync(log, 'utf8')).toContain('fallback');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it('does not credit a failed optional request for a different previously loaded subpath', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    const cache = join(tmp(), 'warm');
    write(
      join(pkg, 'package.json'),
      '{"name":"fixture-pkg","version":"1.0.0","exports":{"./old":"./index.js"}}'
    );
    write(
      join(dir, 'index.js'),
      `const fs=require('node:fs');if(!fs.existsSync(${JSON.stringify(cache)})){require('fixture-pkg/old');fs.writeFileSync(${JSON.stringify(cache)},'warm');}else{try{require('fixture-pkg/never-existed');}catch{}}`
    );
    const candidate = build('b-different-failed-request');
    write(
      join(candidate, 'package.json'),
      '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js"}}'
    );
    const { status, stderr } = cycleBench(
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(1);
    expect(stderr).toContain('no selected workload loaded');
    expect(readFileSync(log, 'utf8')).toBe('');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('does not confirm a failed loader source read through a preserved symlink', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    const unused = join(dir, 'unused/node_modules/fixture-pkg');
    fixture(unused, '0.5.0');
    write(join(unused, 'entry.optional'), 'ignored');
    const linked = join(dir, 'linked/node_modules/fixture-pkg');
    mkdirSync(dirname(linked), { recursive: true });
    symlinkSync(unused, linked, 'dir');
    write(
      join(dir, 'index.js'),
      "require('fixture-pkg');module.exports=import('ignored-optional').catch(()=>({}));"
    );
    const loader = join(dir, 'loader.mjs');
    write(
      loader,
      `import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';const source=pathToFileURL(${JSON.stringify(join(linked, 'entry.optional'))}).href;export const resolve=(specifier,context,nextResolve)=>specifier==='ignored-optional'?{url:source,shortCircuit:true}:nextResolve(specifier,context);export const load=(url,context,nextLoad)=>{if(url===source){readFileSync(new URL(url));throw Error('optional loader failed');}return nextLoad(url,context);};`
    );
    const { status, stderr } = bench(
      { NODE_OPTIONS: `--experimental-loader=${loader}` },
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-preserved-loader-link')}`
    );
    expect(status, stderr).toBe(0);
    expect(versionOf(unused)).toBe('0.5.0');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it.each([false, true])(
    'audits assets consumed by inherited ESM loaders with source symlink=%s',
    (linked) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const source = join(tmp(), 'consumer.custom');
      write(source, 'installed');
      if (linked) {
        symlinkSync(source, join(pkg, 'asset.txt'));
      } else {
        write(join(pkg, 'asset.txt'), 'installed');
      }
      write(
        join(dir, 'index.js'),
        "module.exports=import('./consumer.custom');"
      );
      write(join(dir, 'consumer.custom'), '');
      const loader = join(dir, 'loader.mjs');
      write(
        loader,
        `import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url'; export const resolve=(specifier,context,nextResolve)=>${linked}&&specifier==='./consumer.custom'?{url:pathToFileURL(${JSON.stringify(source)}).href,shortCircuit:true}:nextResolve(specifier,context); export const load=async(url,context,nextLoad)=>{if(url.endsWith('/consumer.custom')){const value=readFileSync(${JSON.stringify(join(pkg, 'asset.txt'))},'utf8');return {format:'module',shortCircuit:true,source:'import {appendFileSync} from "node:fs"; if(!process.env.ISOMER_BENCH_AUDIT)appendFileSync(process.env.FIXTURE_LOG,'+JSON.stringify(value+'\\n')+'); export default '+JSON.stringify(value)+';'};}return nextLoad(url,context);};`
      );
      const candidate = build('b-loader-asset');
      write(join(candidate, 'asset.txt'), 'candidate');
      const { status, stderr } = bench(
        { NODE_OPTIONS: `--experimental-loader=${loader}` },
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(readFileSync(log, 'utf8')).toContain('installed');
      expect(readFileSync(log, 'utf8')).toContain('candidate');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each(['generic', 'nameless', '@scope/nameless'])(
    'does not attribute an unrelated ESM load failure through %s',
    (kind) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const nested = join(dir, 'unused/node_modules/fixture-pkg');
      fixture(nested, '0.5.0');
      const target =
        kind === 'generic'
          ? join(dir, 'unrelated.json')
          : join(nested, 'node_modules', kind, 'data.json');
      write(target, '{}');
      const optional = join(nested, 'optional.json');
      write(optional, '{}');
      write(
        join(dir, 'index.js'),
        "require('fixture-pkg'); module.exports=import('./failures.mjs');"
      );
      write(
        join(dir, 'failures.mjs'),
        kind === 'generic'
          ? `await import(${JSON.stringify(optional)}, {with:{type:'json',unsupported:'x'}}).catch(()=>undefined); await import(${JSON.stringify(target)}, {with:{type:'json',unsupported:'x'}});`
          : `await import(${JSON.stringify(target)});`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-unrelated-esm-${kind.replaceAll('/', '-')}`)}`
      );
      expect(status, stderr).toBe(1);
      expect(stderr).toMatch(/attribute/i);
      expect(stderr).not.toContain('different versions');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('0.5.0');
    },
    60_000
  );

  it('refuses loads hidden behind a persistent cache warmed by a discarded probe', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    const cached = join(tmp(), 'cached-output');
    write(join(pkg, 'index.js'), "module.exports='installed';");
    write(
      join(dir, 'index.js'),
      `const fs=require('node:fs'); const file=${JSON.stringify(cached)}; if(!fs.existsSync(file))fs.writeFileSync(file,require('fixture-pkg')); module.exports=fs.readFileSync(file,'utf8');`
    );
    const candidate = build('b-persistent-cache');
    write(join(candidate, 'index.js'), "module.exports='candidate';");
    const { status, stderr } = cycleBench(
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(1);
    expect(stderr).toContain('no selected workload loaded');
    expect(readFileSync(cached, 'utf8')).toBe('installed');
    expect(readFileSync(log, 'utf8')).toBe('');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it.each([false, true])(
    'refuses discarded fallback loads with another loaded copy=%s',
    (loadBaseline) => {
      const { dir, config, pkg } = installed(['adapter']);
      write(
        join(dir, 'node_modules/adapter/package.json'),
        '{"name":"adapter","main":"index.js"}'
      );
      write(
        join(dir, 'node_modules/adapter/index.js'),
        loadBaseline ? "require('fixture-pkg');" : 'module.exports={};'
      );
      const other = join(dir, 'node_modules/other-adapter');
      write(
        join(other, 'package.json'),
        '{"name":"other-adapter","main":"index.js"}'
      );
      const marker = join(tmp(), 'measured-build');
      write(
        join(other, 'index.js'),
        `const fs=require('node:fs'),path=require('node:path');const req=require('node:module').createRequire(path.join(fs.mkdtempSync(path.join(__dirname,'issuer-')),'noop.cjs'));let current=false;try {req.resolve(path.join(__dirname,'node_modules/fixture-pkg/new.js'));current=true;} catch {req(path.join(__dirname,'node_modules/fixture-pkg/index.js'));}if(!process.env.ISOMER_BENCH_AUDIT)require('node:fs').appendFileSync(${JSON.stringify(marker)},current?'new':'old');`
      );
      const nested = join(other, 'node_modules/fixture-pkg');
      fixture(nested, '1.0.0');
      dependency(nested, 'nested-dep');
      write(
        join(nested, 'package.json'),
        '{"name":"fixture-pkg","version":"1.0.0","exports":{".":"./index.js"}}'
      );
      const candidate = build('b-removes-legacy-load');
      write(
        join(candidate, 'package.json'),
        '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js","./new":"./new.js"}}'
      );
      write(join(candidate, 'new.js'), 'module.exports={};');
      const { status, stderr } = spawnSync(
        process.execPath,
        [
          RUN,
          'compare',
          'load',
          '--runs',
          '1',
          '--scenarios',
          'adapter',
          '--config',
          config,
          '--alias',
          'adapter=other-adapter',
          '--swap',
          `fixture-pkg=${candidate}`,
        ],
        {
          encoding: 'utf8',
          timeout: 25_000,
          env: { ...process.env, FIXTURE_LOG: log },
        }
      );
      expect(status, stderr).toBe(1);
      expect(stderr).toContain(
        loadBaseline
          ? 'discovery repeated a staging state'
          : 'no selected workload loaded'
      );
      expect(existsSync(marker)).toBe(false);
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it.each([false, true])(
    'refuses lookup-only candidate copies with another loaded copy=%s',
    (loadBaseline) => {
      const { dir, config, pkg } = installed(['adapter']);
      write(
        join(dir, 'node_modules/adapter/package.json'),
        '{"name":"adapter","main":"index.js"}'
      );
      write(
        join(dir, 'node_modules/adapter/index.js'),
        loadBaseline ? "require('fixture-pkg');" : 'module.exports={};'
      );
      const other = join(dir, 'node_modules/other-adapter');
      write(
        join(other, 'package.json'),
        '{"name":"other-adapter","main":"index.js"}'
      );
      write(
        join(other, 'index.js'),
        `try {require.resolve('fixture-pkg/new');} catch(error) {console.error(error);process.exitCode=1;}`
      );
      const nested = join(other, 'node_modules/fixture-pkg');
      fixture(nested, '1.0.0');
      write(
        join(nested, 'package.json'),
        '{"name":"fixture-pkg","version":"1.0.0","exports":{".":"./index.js"}}'
      );
      const candidate = build(`b-lookup-only-${loadBaseline}`);
      write(
        join(candidate, 'package.json'),
        '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js","./new":"./new.js"}}'
      );
      write(join(candidate, 'new.js'), 'module.exports={};');
      const { status, stderr } = spawnSync(
        process.execPath,
        [
          RUN,
          'compare',
          'load',
          '--runs',
          '1',
          '--scenarios',
          'adapter',
          '--config',
          config,
          '--alias',
          'adapter=other-adapter',
          '--swap',
          `fixture-pkg=${candidate}`,
        ],
        {
          encoding: 'utf8',
          timeout: 25_000,
          env: { ...process.env, FIXTURE_LOG: log },
        }
      );
      expect(status, stderr).toBe(1);
      expect(stderr).toContain(
        loadBaseline
          ? 'not defined by "exports"'
          : 'no selected workload loaded'
      );
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it('does not count import.meta.resolve as an ESM module load', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    write(join(dir, 'index.js'), `module.exports=import('./metadata.mjs');`);
    write(join(dir, 'metadata.mjs'), `import.meta.resolve('fixture-pkg');`);
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-esm-metadata-only')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('not installed for any config');
    expect(readFileSync(log, 'utf8')).toBe('');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('names an incompatible installed copy when the primary logged export fails', () => {
    const { dir, config, pkg } = installed(['adapter']);
    write(
      join(dir, 'node_modules/adapter/package.json'),
      '{"name":"adapter","main":"index.js"}'
    );
    write(
      join(dir, 'node_modules/adapter/index.js'),
      "require('fixture-pkg');"
    );
    const other = join(dir, 'node_modules/other-adapter');
    write(
      join(other, 'package.json'),
      '{"name":"other-adapter","main":"index.js"}'
    );
    write(
      join(other, 'index.js'),
      `try {require('fixture-pkg/new');} catch(error) {console.error(error);process.exitCode=1;}`
    );
    const nested = join(other, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    write(
      join(nested, 'package.json'),
      '{"name":"fixture-pkg","version":"0.5.0","exports":{".":"./index.js"}}'
    );
    const candidate = build('b-incompatible-primary');
    write(
      join(candidate, 'package.json'),
      '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js","./new":"./new.js"}}'
    );
    write(join(candidate, 'new.js'), "module.exports=require('./index.js');");
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'adapter',
      '--config',
      config,
      '--alias',
      'adapter=other-adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('different versions');
    expect(stderr).toContain(`0.5.0 at ${nested}`);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('0.5.0');
  }, 60_000);

  it.each(['fork', 'worker', 'worker-esm'])(
    'refuses unauditable %s workloads before timing',
    (kind) => {
      const { config, pkg } = installed();
      const candidate = build(`b-${kind}`, {
        body:
          kind === 'fork'
            ? `try {require('node:child_process').fork(require('node:path').join(__dirname, 'child.mjs'), {stdio:['ignore','ignore','ignore','ignore','ipc']});} catch {}`
            : kind === 'worker'
              ? `try {new (require('node:worker_threads').Worker)('require("fixture-pkg")', {eval:true, env:{}});} catch {}`
              : `import('node:worker_threads').then(({Worker}) => {try {new Worker('require("fixture-pkg")', {eval:true, env:{}});} catch {}});`,
      });
      write(
        join(candidate, 'child.mjs'),
        `process.send('ready', () => process.disconnect());`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status).not.toBe(0);
      expect(stderr).toContain(
        'workload workers and forked Node processes cannot be audited'
      );
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each([false, true])(
    'audits inherited worker loads with subclass=%s',
    (subclass) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const helper = join(dir, 'worker');
      const nested = join(helper, 'node_modules/fixture-pkg');
      fixture(nested, '1.0.0', { label: 'worker-a' });
      dependency(nested, 'worker-dep');
      write(join(helper, 'worker.cjs'), `require('fixture-pkg');`);
      write(
        join(dir, 'index.js'),
        `require('fixture-pkg');const {Worker}=require('node:worker_threads');class CustomWorker extends Worker { check() {return 123;} } const Thread = ${subclass ? 'CustomWorker' : 'Worker'};const thread = new Thread(require('node:path').join(__dirname, 'worker/worker.cjs'));${subclass ? 'if(thread.check() !== 123) throw Error("lost subclass");' : ''}`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-worker-inherited-${subclass}`)}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toEqual([
        '1.0.0 installed-dep',
        '2.0.0 installed-dep',
        '2.0.0 worker-dep',
        'worker-a worker-dep',
      ]);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it.each(['path', 'symlink', 'stream-fd', 'async-fd', 'promise-handle'])(
    'discovers package assets read via %s',
    (kind) => {
      const { dir, config, pkg } = installed(['./index.js']);
      write(join(pkg, 'data.txt'), 'installed');
      const candidate = build(`b-asset-${kind}`);
      write(join(candidate, 'data.txt'), 'candidate');
      const link = join(dir, 'asset.txt');
      symlinkSync(join(pkg, 'data.txt'), link, 'file');
      const ignored = join(dir, 'nested/node_modules/fixture-pkg');
      fixture(ignored, '0.5.0');
      write(join(ignored, 'data.txt'), 'ignored');
      const content =
        kind === 'async-fd'
          ? `fs.open(require.resolve('fixture-pkg/data.txt'), 'r', (error,fd) => {if(error)throw error;const stream=fs.createReadStream(${JSON.stringify(join(ignored, 'data.txt'))},{fd});let value='';stream.on('data',part=>{value+=part;});stream.on('end',()=>append(value));});`
          : kind === 'promise-handle'
            ? `fs.promises.open(require.resolve('fixture-pkg/data.txt'), 'r').then(async handle => {try {append(await handle.readFile('utf8'));} finally {await handle.close();}});`
            : kind === 'stream-fd'
              ? `const fd = fs.openSync(require.resolve('fixture-pkg/data.txt'), 'r');const stream = fs.createReadStream(${JSON.stringify(join(ignored, 'data.txt'))}, {fd});let value='';stream.on('data', part => {value += part;});stream.on('end', () => append(value));`
              : `append(fs.readFileSync(${kind === 'symlink' ? JSON.stringify(link) : "require.resolve('fixture-pkg/data.txt')"}, 'utf8'));`;
      write(
        join(dir, 'index.js'),
        `const fs = require('node:fs');const append = value => {if (!process.env.ISOMER_BENCH_AUDIT) fs.appendFileSync(process.env.FIXTURE_LOG, value+'\\n');};${content}`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toEqual(['candidate', 'installed']);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(ignored)).toBe('0.5.0');
    },
    60_000
  );

  it('discovers target modules preloaded only in inherited workers', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    const nested = join(dir, 'worker/node_modules/fixture-pkg');
    fixture(nested, '1.0.0');
    dependency(nested, 'preloaded-dep');
    const preload = join(dir, 'preload.cjs');
    write(
      preload,
      `if (!require('node:worker_threads').isMainThread) require(${JSON.stringify(nested)});`
    );
    write(join(dir, 'worker/child.cjs'), '');
    write(
      join(dir, 'index.js'),
      `new (require('node:worker_threads').Worker)(require('node:path').join(__dirname, 'worker/child.cjs'));`
    );
    const { status, stderr } = bench(
      { NODE_OPTIONS: `--require ${JSON.stringify(preload)}` },
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-preloaded-worker')}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 preloaded-dep', '2.0.0 preloaded-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('1.0.0');
  }, 60_000);

  it('does not enumerate the module cache for repeated cached loads', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    write(
      join(dir, 'index.js'),
      `require('fixture-pkg');const keys=Object.keys;let enumerations=0;Object.keys=function(value){if(value===require.cache) enumerations++;return keys(value);};try {for(let i=0;i<1000;i++) require('fixture-pkg');if(enumerations > 1) throw Error('repeated module-cache enumeration');} finally {Object.keys=keys;}`
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-cached-loads')}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it.each([false, true])(
    'discovers an outgoing asset link with parent traversal=%s',
    (traversal) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const outside = tmp();
      write(join(outside, 'installed.txt'), 'installed');
      write(join(outside, 'candidate.txt'), 'candidate');
      symlinkSync(
        join(outside, 'installed.txt'),
        join(pkg, 'data.txt'),
        'file'
      );
      const candidate = build(`b-outgoing-asset-link-${traversal}`);
      symlinkSync(
        join(outside, 'candidate.txt'),
        join(candidate, 'data.txt'),
        'file'
      );
      mkdirSync(join(pkg, 'inside'));
      mkdirSync(join(candidate, 'inside'));
      write(
        join(dir, 'index.js'),
        `const fs=require('node:fs');const value=fs.readFileSync(__dirname + '/node_modules/fixture-pkg/${traversal ? 'inside/../' : ''}data.txt','utf8');if(!process.env.ISOMER_BENCH_AUDIT)fs.appendFileSync(process.env.FIXTURE_LOG,value+'\\n');`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toEqual(['candidate', 'installed']);
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each(['package', 'alias', 'self'])(
    'discovers external CommonJS entry symlinks through %s',
    (kind) => {
      const { dir, pkg, config: outerConfig } = installed();
      const outside = tmp();
      write(
        join(outside, 'installed.cjs'),
        `if(!process.env.ISOMER_BENCH_AUDIT)require('node:fs').appendFileSync(process.env.FIXTURE_LOG,'installed\\n');`
      );
      write(
        join(outside, 'candidate.cjs'),
        `if(!process.env.ISOMER_BENCH_AUDIT)require('node:fs').appendFileSync(process.env.FIXTURE_LOG,'candidate\\n');`
      );
      const candidate = build(`b-external-entry-${kind}`);
      for (const [path, file, version] of [
        [pkg, 'installed.cjs', '1.0.0'],
        [candidate, 'candidate.cjs', '2.0.0'],
      ] as const) {
        rmSync(join(path, 'index.js'));
        symlinkSync(join(outside, file), join(path, 'index.js'), 'file');
        write(
          join(path, 'package.json'),
          JSON.stringify({
            name: 'fixture-pkg',
            version,
            main: 'index.js',
            exports: { '.': './index.js' },
          })
        );
      }
      const entry = kind === 'alias' ? 'fixture-alias' : 'fixture-pkg';
      if (kind === 'alias') {
        symlinkSync(pkg, join(dir, 'node_modules/fixture-alias'), 'dir');
      }
      const config =
        kind === 'self' ? join(pkg, 'isomer-bench.config.cjs') : outerConfig;
      write(
        config,
        `module.exports=${JSON.stringify({ name: 'linked-entry', entries: [entry] })};`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        entry,
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toEqual(['candidate', 'installed']);
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each([true, false])(
    'does not credit a farther alias when the nearer winner has manifest=%s',
    (withManifest) => {
      const { dir, pkg } = installed();
      const consumer = join(dir, 'consumer');
      const near = join(consumer, 'node_modules/entry');
      const shared = join(tmp(), 'shared.cjs');
      write(shared, 'module.exports={};');
      mkdirSync(near, { recursive: true });
      if (withManifest) {
        write(
          join(near, 'package.json'),
          '{"name":"other-pkg","main":"index.js"}'
        );
      }
      symlinkSync(shared, join(near, 'index.js'), 'file');
      rmSync(join(pkg, 'index.js'));
      symlinkSync(shared, join(pkg, 'index.js'), 'file');
      symlinkSync(pkg, join(dir, 'node_modules/entry'), 'dir');
      const config = join(consumer, 'isomer-bench.config.cjs');
      write(
        config,
        `module.exports={name:'lookup-winner',entries:['./index.js']};`
      );
      write(join(consumer, 'index.js'), `require('entry');`);
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-nearer-winner-${withManifest}`)}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('not installed for any config');
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it
    .skipIf(
      typeof (
        createRequire(import.meta.url)(
          'node:module'
        ) as typeof import('node:module')
      ).registerHooks !== 'function'
    )
    .each(['ordinary', 'self', 'caught-failure'])(
    'does not credit overridden native hook results for %s loads',
    (kind) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const replacement = join(tmp(), 'replacement.cjs');
      write(
        replacement,
        kind === 'caught-failure'
          ? `throw Error('replacement failed');`
          : 'module.exports={};'
      );
      write(
        join(dir, 'index.js'),
        `const {registerHooks,createRequire}=require('node:module');const {pathToFileURL}=require('node:url');registerHooks({resolve(specifier,context,next){const result=next(specifier,context);return specifier==='fixture-pkg' ? {url:pathToFileURL(${JSON.stringify(replacement)}).href,shortCircuit:true} : result;}});const load=${kind === 'self' ? `createRequire(${JSON.stringify(join(pkg, 'probe.cjs'))})` : 'require'};try{load('fixture-pkg');}catch{}`
      );
      if (kind === 'self') {
        write(
          join(pkg, 'package.json'),
          '{"name":"fixture-pkg","version":"1.0.0","exports":{".":"./index.js"}}'
        );
      }
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-overridden-hook-${kind}`)}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('not installed for any config');
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each([false, true])(
    'discovers package assets through directory symlinks with traversal=%s',
    (traversal) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const outside = tmp();
      write(join(outside, 'installed/logo.txt'), 'installed');
      write(join(outside, 'candidate/logo.txt'), 'candidate');
      const candidate = build(`b-directory-asset-${traversal}`);
      symlinkSync(join(outside, 'installed'), join(pkg, 'assets'), 'dir');
      symlinkSync(join(outside, 'candidate'), join(candidate, 'assets'), 'dir');
      mkdirSync(join(pkg, 'inside'));
      mkdirSync(join(candidate, 'inside'));
      write(
        join(dir, 'index.js'),
        `const fs=require('node:fs');const value=fs.readFileSync(__dirname+'/node_modules/fixture-pkg/${traversal ? 'inside/../' : ''}assets/logo.txt','utf8');if(!process.env.ISOMER_BENCH_AUDIT)fs.appendFileSync(process.env.FIXTURE_LOG,value+'\\n');`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toEqual(['candidate', 'installed']);
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each(['options-paths', 'skipped-subpath'])(
    'uses the actually loaded copy for %s resolution',
    (kind) => {
      const { dir, pkg } = installed();
      const consumer = join(dir, 'consumer');
      const near = join(consumer, 'node_modules/fixture-pkg');
      fixture(near, '0.5.0');
      dependency(near, 'unused-dep');
      write(join(pkg, 'sub.js'), `module.exports=require('./index.js');`);
      const candidate = build(`b-actual-${kind}`);
      write(join(candidate, 'sub.js'), `module.exports=require('./index.js');`);
      const config = join(consumer, 'isomer-bench.config.cjs');
      write(
        config,
        `module.exports={name:'actual-copy',entries:['./index.js']};`
      );
      write(
        join(consumer, 'index.js'),
        kind === 'options-paths'
          ? `require(require.resolve('fixture-pkg',{paths:[${JSON.stringify(dir)}]}));`
          : `require('fixture-pkg/sub');`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
      expect(versionOf(near)).toBe('0.5.0');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it('does not credit a discarded asset lookup followed by an independent read', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    const shared = join(tmp(), 'shared.txt');
    write(shared, 'shared');
    symlinkSync(shared, join(pkg, 'data.txt'), 'file');
    write(
      join(dir, 'index.js'),
      `require.resolve('fixture-pkg/data.txt');require('node:fs').readFileSync(${JSON.stringify(shared)});`
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-discarded-reference')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('not installed for any config');
    expect(readFileSync(log, 'utf8')).toBe('');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('uses physical traversal for directory symlinks followed by dot-dot', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    fixture(pkg, '0.5.0');
    const outside = tmp();
    write(join(outside, 'base/deep/marker'), '');
    const actual = join(outside, 'base/node_modules/fixture-pkg');
    fixture(actual, '1.0.0');
    write(join(actual, 'data.txt'), 'installed');
    const candidate = build('b-physical-traversal');
    write(join(candidate, 'data.txt'), 'candidate');
    symlinkSync(join(outside, 'base/deep'), join(dir, 'path'), 'dir');
    const input = `${dir}/path/../node_modules/fixture-pkg/data.txt`;
    write(
      join(dir, 'index.js'),
      `const fs=require('node:fs');const value=fs.readFileSync(${JSON.stringify(input)},'utf8');if(!process.env.ISOMER_BENCH_AUDIT)fs.appendFileSync(process.env.FIXTURE_LOG,value+'\\n');`
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['candidate', 'installed']);
    expect(versionOf(pkg)).toBe('0.5.0');
    expect(versionOf(actual)).toBe('1.0.0');
  }, 60_000);

  it('preserves callback-free asynchronous file closes', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    write(
      join(dir, 'index.js'),
      `require('fixture-pkg');const fs=require('node:fs');fs.close(fs.openSync(__filename,'r'));fs.close(fs.openSync(__filename,'r'), undefined);`
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-callback-free-close')}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it.skipIf(
    typeof (
      createRequire(import.meta.url)(
        'node:module'
      ) as typeof import('node:module')
    ).registerHooks !== 'function'
  )(
    'preserves native synchronous module hooks',
    () => {
      const { dir, config, pkg } = installed(['./index.js']);
      write(
        join(dir, 'index.js'),
        `const {registerHooks} = require('node:module');const {pathToFileURL} = require('node:url');registerHooks({resolve(specifier, context, next) {return specifier === 'redirected-entry' ? {url:pathToFileURL(require.resolve('fixture-pkg')).href, shortCircuit:true} : next(specifier, context);}});require('redirected-entry');`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build('b-native-hooks')}`
      );
      expect(status, stderr).toBe(0);
      expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each(['cause', 'message', 'coercion', 'proxy'])(
    'does not evaluate lazy %s hooks while auditing console arguments',
    (kind) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const effect = `require('fixture-pkg');return 'lazy';`;
      const object =
        kind === 'proxy' ? `new Proxy({}, {get(){${effect}}})` : '{}';
      const setup =
        kind === 'coercion'
          ? `Object.defineProperty(object,Symbol.toPrimitive,{value(){${effect}}});`
          : kind === 'proxy'
            ? ''
            : `Object.defineProperty(object,${JSON.stringify(kind)},{enumerable:true,get(){${effect}}});`;
      write(
        join(dir, 'index.js'),
        `const object=${object};${setup}console.error(object);console.warn(object);`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-lazy-logger-${kind}`)}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('not installed for any config');
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each(['throw', 'wrapped', 'uncaught'])(
    'preserves unrelated %s failures after caught optional lookup hints',
    (kind) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const helper = join(dir, 'helper');
      const nested = join(helper, 'node_modules/fixture-pkg');
      fixture(nested, '0.5.0');
      write(
        join(nested, 'package.json'),
        '{"name":"fixture-pkg","version":"0.5.0","exports":{".":"./index.js"}}'
      );
      write(
        join(helper, 'index.cjs'),
        `try {require.resolve('fixture-pkg/optional');} catch(error) {${kind === 'wrapped' ? 'console.error(error);' : ''}}`
      );
      const failure =
        kind === 'wrapped'
          ? `throw new Error('unrelated workload failure',{cause:Error('unrelated detail')});`
          : `throw Error('unrelated workload failure');`;
      write(
        join(dir, 'index.js'),
        `require('fixture-pkg');require('./helper/index.cjs');${kind === 'uncaught' ? `setImmediate(()=>{${failure}});` : failure}`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-unrelated-failure-${kind}`)}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('unrelated workload failure');
      expect(stderr).not.toContain('different versions');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('0.5.0');
    },
    60_000
  );

  it('reports a structured failure promptly after many optional lookups and warnings', () => {
    const { dir, config, pkg } = installed(['./index.js']);
    const helper = join(dir, 'helper');
    const nested = join(helper, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    write(
      join(nested, 'package.json'),
      '{"name":"fixture-pkg","version":"0.5.0","exports":{".":"./index.js"}}'
    );
    write(
      join(helper, 'index.cjs'),
      `for(let index=0;index<2000;index++){try {require.resolve('fixture-pkg/optional-'+index);} catch {}console.warn('using fallback');}`
    );
    write(
      join(dir, 'index.js'),
      `require('fixture-pkg');require('./helper/index.cjs');throw Error('structured stress failure');`
    );
    const { status, stderr } = spawnSync(
      process.execPath,
      [
        RUN,
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build('b-structured-warning-stress')}`,
      ],
      {
        encoding: 'utf8',
        timeout: 25_000,
        maxBuffer: 10e6,
        env: { ...process.env, FIXTURE_LOG: log },
      }
    );
    expect(status, stderr).toBe(1);
    expect(stderr).toContain('structured stress failure');
    expect(stderr).not.toContain('different versions');
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('0.5.0');
  }, 60_000);

  it.each(['support', '@scope/support', 'nameless'])(
    'does not credit preserved dependency %s as use of its parent package',
    (name) => {
      const { dir, config, pkg } = installed(['./index.js']);
      const dependencyPath = join(pkg, 'node_modules', name);
      if (name === 'nameless') {
        write(join(dependencyPath, 'index.js'), 'module.exports=123;');
      } else {
        const support = tmp();
        write(join(support, 'package.json'), JSON.stringify({ name }));
        write(join(support, 'logo.txt'), 'support');
        mkdirSync(dirname(dependencyPath), { recursive: true });
        symlinkSync(support, dependencyPath, 'dir');
      }
      write(
        join(dir, 'index.js'),
        name === 'nameless'
          ? `require(${JSON.stringify(join(dependencyPath, 'index.js'))});`
          : `require('node:fs').readFileSync(${JSON.stringify(join(dependencyPath, 'logo.txt'))});`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        './index.js',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-preserved-dependency-${name.replaceAll('/', '-')}`)}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('not installed for any config');
      expect(readFileSync(log, 'utf8')).toBe('');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it('does not treat caught optional export failures as loaded copies', () => {
    const { config, dir, pkg } = installed();
    const helper = join(dir, 'node_modules/helper');
    write(join(helper, 'package.json'), '{"name":"helper","main":"index.js"}');
    const nested = join(helper, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    write(
      join(nested, 'package.json'),
      '{"name":"fixture-pkg","version":"0.5.0","exports":{".":"./index.js"}}'
    );
    write(
      join(helper, 'index.js'),
      `try {require('fixture-pkg/optional');} catch {}
module.exports = {};`
    );
    write(join(dir, 'index.js'), `require('fixture-pkg');require('helper');`);
    write(
      config,
      `module.exports = ${JSON.stringify({ name: 'optional-exports', entries: ['./index.js'], nodeOnly: ['./index.js'] })};`
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-optional-export')}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('0.5.0');
  }, 60_000);

  it('does not count dormant external source imports as loaded copies', () => {
    const entry = './src/index.ts';
    const { dir, config, pkg } = installed([entry], { build: 'source' });
    write(
      join(dir, entry),
      `export const unused = () => require('fixture-pkg');`
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-dormant-external')}`
    );
    expect(status).not.toBe(0);
    expect(stderr).toContain('not installed for any config');
    expect(readFileSync(log, 'utf8')).toBe('');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('discovers a TypeScript package fully inlined by source-load preparation', () => {
    const entry = './src/index.ts';
    const { dir, config, pkg } = installed([entry], { build: 'source' });
    fixture(pkg, '1.0.0', {
      main: 'index.ts',
      body: 'export const value: number = 1;',
    });
    write(join(dir, entry), "export { value } from 'fixture-pkg';");
    const candidate = build('b-inlined-ts', {
      main: 'index.ts',
      body: 'export const value: number = 2;',
    });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      entry,
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('loads discovery hooks from a checkout path containing a hash', () => {
    const { config, pkg } = installed();
    const tool = join(tmp(), 'tool#hash/packages/isomer-benchmarks');
    mkdirSync(tool, { recursive: true });
    const source = dirname(dirname(RUN));
    cpSync(join(source, 'cli'), join(tool, 'cli'), { recursive: true });
    for (const name of ['lib', 'node_modules']) {
      symlinkSync(join(source, name), join(tool, name), 'dir');
    }
    const { status, stderr } = spawnSync(
      process.execPath,
      [
        join(tool, 'cli/run.cjs'),
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build('b-hash-path')}`,
      ],
      { encoding: 'utf8', env: { ...process.env, FIXTURE_LOG: log } }
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('does not count external-only entry metadata as a bundled package', () => {
    const { config } = installed(['react/jsx-runtime'], {
      nodeOnly: ['react/jsx-runtime'],
    });
    const candidate = join(tmp(), 'react');
    write(
      join(candidate, 'package.json'),
      '{"name":"react","version":"99.0.0","main":"index.js"}'
    );
    write(join(candidate, 'index.js'), 'module.exports = {};');
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      'react/jsx-runtime',
      '--config',
      config,
      '--swap',
      `react=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('not installed for any config');
  }, 60_000);

  it.each(['size', 'source'])(
    'discovers a candidate-only export when %s preparation fails',
    (kind) => {
      const source = kind === 'source';
      const extension = source ? 'ts' : 'js';
      const entry = source ? './src/index.ts' : 'fixture-pkg';
      const { dir, config, pkg } = installed(
        [entry],
        source ? { build: 'source' } : { nodeOnly: [entry] }
      );
      fixture(pkg, '1.0.0', {
        main: `index.${extension}`,
        body: source ? 'export const value: number = 1;' : '',
      });
      write(
        join(pkg, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '1.0.0',
          exports: { '.': `./index.${extension}` },
        })
      );
      if (source) {
        write(join(dir, entry), "export { value } from 'fixture-pkg';");
      }
      const helper = join(dir, 'node_modules/helper');
      write(
        join(helper, 'package.json'),
        JSON.stringify({ name: 'helper', main: `index.${extension}` })
      );
      write(
        join(helper, `index.${extension}`),
        source
          ? "export { value } from 'fixture-pkg/new';"
          : "module.exports = require('fixture-pkg/new');"
      );
      const nested = join(helper, 'node_modules/fixture-pkg');
      fixture(nested, '1.0.0', { main: `index.${extension}` });
      dependency(nested, 'nested-dep');
      write(
        join(nested, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '1.0.0',
          exports: { '.': `./index.${extension}` },
        })
      );
      const candidate = build(`b-diagnostic-${kind}`, {
        main: `index.${extension}`,
        body: source ? "export { value } from 'helper';" : "require('helper');",
      });
      write(
        join(candidate, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '2.0.0',
          exports: {
            '.': `./index.${extension}`,
            './new': `./new.${extension}`,
          },
        })
      );
      write(
        join(candidate, `new.${extension}`),
        source ? 'export const value: number = 2;' : 'exports.value = 2;'
      );
      const { status, stderr } = bench(
        {},
        'compare',
        source ? 'load' : 'size',
        '--runs',
        '1',
        '--scenarios',
        entry,
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it('substitutes candidate files beneath a nameless module scope', () => {
    const { dir, config, pkg } = installed(['./entry.cjs']);
    const main = 'dist/cjs/index.js';
    fixture(pkg, '1.0.0', { main });
    write(join(pkg, 'dist/cjs/package.json'), '{"type":"commonjs"}');
    write(
      join(dir, 'entry.cjs'),
      `require(${JSON.stringify(join(pkg, main))});`
    );
    const adapter = join(dir, 'node_modules/adapter');
    write(
      join(adapter, 'package.json'),
      '{"name":"adapter","main":"index.js"}'
    );
    write(join(adapter, 'index.js'), "require('fixture-pkg');");
    const nested = join(adapter, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    const candidate = build('b-nameless-target', {
      main,
      body: "require('alias-only');",
    });
    write(join(candidate, 'dist/cjs/package.json'), '{"type":"commonjs"}');
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './entry.cjs',
      '--config',
      config,
      '--alias',
      'alias-only=adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('different versions');
    expect(stderr).toContain(nested);
  }, 60_000);

  it('resolves a top-level alias exported only by the candidate', () => {
    const { config, pkg } = installed();
    const candidate = build('b-new-export');
    write(
      join(candidate, 'package.json'),
      JSON.stringify({
        name: 'fixture-pkg',
        version: '2.0.0',
        exports: { '.': './index.js', './new': './new.js' },
      })
    );
    write(join(candidate, 'new.js'), "module.exports = require('./index.js');");
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--alias',
      'fixture-pkg=fixture-pkg/new',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('ignores development-only alias requests', () => {
    const { dir, config } = installed();
    const adapter = join(dir, 'node_modules/other-adapter');
    write(
      join(adapter, 'package.json'),
      '{"name":"other-adapter","main":"index.js","dependencies":{"fixture-pkg":"*"}}'
    );
    write(join(adapter, 'index.js'), "require('fixture-pkg');");
    fixture(join(adapter, 'node_modules/fixture-pkg'), '0.5.0');
    const candidate = build('b-development', {
      body: "if (process.env.NODE_ENV !== 'production') require('dev-only');",
    });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--alias',
      'dev-only=other-adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
  }, 60_000);

  it('follows import-only exports to CommonJS alias requests', () => {
    const { dir, config } = installed();
    write(
      join(dir, 'node_modules/import-only/package.json'),
      '{"name":"import-only","exports":{"import":"./index.cjs"}}'
    );
    write(
      join(dir, 'node_modules/import-only/index.cjs'),
      "require('alias-only');"
    );
    const adapter = join(dir, 'node_modules/other-adapter');
    write(
      join(adapter, 'package.json'),
      '{"name":"other-adapter","main":"dist/cjs/index.cjs","dependencies":{"fixture-pkg":"*"}}'
    );
    write(join(adapter, 'dist/cjs/package.json'), '{"type":"commonjs"}');
    write(join(adapter, 'dist/cjs/index.cjs'), "require('fixture-pkg');");
    const nested = join(adapter, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    const candidate = build('b-import-only', {
      body: "import('import-only');",
    });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--alias',
      'alias-only=other-adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('different versions');
    expect(stderr).toContain(nested);
  }, 60_000);

  it('keeps candidate discovery separate for each installed copy', () => {
    const first = installed(['./one.js']);
    const second = installed(['./two.js']);
    const nested: string[] = [];
    for (const [index, each] of [first, second].entries()) {
      write(
        join(each.dir, index === 0 ? 'one.js' : 'two.js'),
        "require('fixture-pkg');"
      );
      const adapter = join(each.pkg, 'node_modules/adapter');
      write(
        join(adapter, 'package.json'),
        '{"name":"adapter","main":"index.js"}'
      );
      write(join(adapter, 'index.js'), "require('fixture-pkg');");
      const target = join(adapter, 'node_modules/fixture-pkg');
      fixture(target, '1.0.0');
      dependency(target, `nested-${index}`);
      nested.push(target);
    }
    const candidate = build('b-multiple-contexts', {
      body: "require('alias-only');",
    });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './one.js,./two.js',
      '--config',
      first.config,
      '--config',
      second.config,
      '--alias',
      'alias-only=adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    for (const [index, target] of nested.entries()) {
      expect(loaded()).toContain(`2.0.0 nested-${index}`);
      expect(versionOf(target)).toBe('1.0.0');
    }
  }, 60_000);

  it.each(['size', 'load'])(
    'discovers copies introduced by the candidate %s graph',
    (suite) => {
      const { dir, config } = installed(['fixture-pkg'], {
        nodeOnly: ['fixture-pkg'],
      });
      const helper = join(dir, 'node_modules/helper');
      write(
        join(helper, 'package.json'),
        '{"name":"helper","main":"index.js"}'
      );
      write(
        join(helper, 'index.js'),
        "module.exports = require('fixture-pkg');"
      );
      const nested = join(helper, 'node_modules/fixture-pkg');
      fixture(nested, '0.5.0');
      dependency(nested, 'nested');
      const candidate = build('b-size-new-dependency', {
        body: "require('helper');",
      });
      const { status, stderr } = bench(
        {},
        'compare',
        suite,
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('different versions');
      expect(stderr).toContain(nested);
    },
    60_000
  );

  it('ignores unused aliases even when their destinations have different target versions', () => {
    const { dir, config, pkg } = installed();
    for (const name of ['unused', 'other-adapter']) {
      write(
        join(dir, 'node_modules', name, 'package.json'),
        JSON.stringify({
          name,
          main: 'index.js',
          dependencies: { 'fixture-pkg': '*' },
        })
      );
      write(
        join(dir, 'node_modules', name, 'index.js'),
        "require('fixture-pkg');"
      );
    }
    const nested = join(
      dir,
      'node_modules/other-adapter/node_modules/fixture-pkg'
    );
    fixture(nested, '0.5.0');
    dependency(nested, 'unused-dep');
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--alias',
      'unused=other-adapter',
      '--swap',
      `fixture-pkg=${build('b-unused-alias')}`
    );
    expect(status, stderr).toBe(0);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('0.5.0');
  }, 60_000);

  it('discovers alias-only requests introduced by the candidate', () => {
    const { dir, config, pkg } = installed();
    const adapter = join(dir, 'node_modules/other-adapter');
    write(
      join(adapter, 'package.json'),
      '{"name":"other-adapter","main":"index.js","dependencies":{"fixture-pkg":"*"}}'
    );
    write(join(adapter, 'index.js'), "require('fixture-pkg');");
    const nested = join(adapter, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    dependency(nested, 'nested-dep');
    const candidate = build('b-alias-only', { body: "require('alias-only');" });
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--alias',
      'alias-only=other-adapter',
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('the suites load different versions');
    expect(stderr).toContain('0.5.0 at');
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('ignores an unused target declared by a bundled sibling', () => {
    const { dir, config, pkg } = installed(['./index.js'], {
      nodeOnly: ['./index.js'],
    });
    const sibling = join(dir, 'node_modules/sibling');
    write(
      join(sibling, 'package.json'),
      '{"name":"sibling","main":"index.js","dependencies":{"fixture-pkg":"*"}}'
    );
    write(join(sibling, 'index.js'), 'export const helper = 1;');
    const nested = join(sibling, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    dependency(nested, 'unused-dep');
    write(
      join(dir, 'index.js'),
      "import value from 'fixture-pkg'; import { helper } from 'sibling'; export { value, helper };"
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      './index.js',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-size-unused-sibling')}`
    );
    expect(status, stderr).toBe(0);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('0.5.0');
  }, 60_000);

  it('escalates cancellation when the swapped build ignores SIGTERM', async () => {
    const { pkg, config } = installed();
    const other = build('b-ignores-term', {
      body: `process.on('SIGTERM', () => {}); require('node:fs').appendFileSync(process.env.FIXTURE_LOG, 'ignoring ' + process.pid); setInterval(() => {}, 1000);`,
    });
    const child = spawn(
      process.execPath,
      [
        RUN,
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`,
      ],
      {
        env: { ...process.env, FIXTURE_LOG: log },
        stdio: ['ignore', 'ignore', 'pipe'],
      }
    );
    const closed = new Promise<number | null>((resolve) =>
      child.once('close', resolve)
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await ready(child, log, 'ignoring');
      child.kill('SIGTERM');
      const code = await Promise.race([
        closed,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('ignored cancellation')),
            8_000
          );
        }),
      ]);
      expect(code).toBe(143);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(leftovers(pkg)).toEqual([]);
    } finally {
      clearTimeout(timer);
      const match = readFileSync(log, 'utf8').match(/ignoring (\d+)/);
      if (match) {
        try {
          process.kill(Number(match[1]), 'SIGKILL');
        } catch (error) {
          expect((error as NodeJS.ErrnoException).code).toBe('ESRCH');
        }
      }
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      await closed;
    }
  }, 30_000);

  it('loads each build on its own side, with the installed dependencies, and puts the installed one back', () => {
    const { pkg, config } = installed();
    const other = build('b-ok');
    const into = tmp();
    cpSync(other, join(into, 'package'), { recursive: true });
    execFileSync('tar', ['-czf', join(into, 'b.tgz'), '-C', into, 'package']);
    const extractions = tmp();
    const { status, stderr } = bench(
      { TMPDIR: extractions },
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${join(into, 'b.tgz')}`
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(existsSync(join(pkg, 'node_modules/fixture-dep'))).toBe(true);
    expect(leftovers(pkg)).toEqual([]);
    expect(readdirSync(extractions)).toEqual([]);
    expect(existsSync(other)).toBe(true);
  }, 60_000);

  it('names the side whose child failed, and puts the installed build back', () => {
    const { pkg, config } = installed();
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-throws', { body: "throw new Error('broken build');" })}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('load fixture-pkg failed on side b (Swapped)');
    expect(stderr).toContain('broken build');
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(leftovers(pkg)).toEqual([]);
  }, 60_000);

  it('stops on SIGTERM while a swapped-side child runs, and puts the installed build back', async () => {
    const { pkg, config } = installed();
    const other = build('b-hangs', {
      body: "require('node:fs').appendFileSync(process.env.FIXTURE_LOG, 'ready-swapped'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);",
    });
    const child = spawn(
      process.execPath,
      [
        RUN,
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`,
      ],
      {
        env: { ...process.env, FIXTURE_LOG: log },
        stdio: ['ignore', 'ignore', 'pipe'],
      }
    );
    const exited = new Promise<number | null>((resolve) =>
      child.on('exit', (code) => resolve(code))
    );
    try {
      await ready(child, log, 'ready-swapped');
      const killed = Date.now();
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      expect(Date.now() - killed).toBeLessThan(10_000);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      await exited;
    }
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(leftovers(pkg)).toEqual([]);
  }, 60_000);

  it.each([
    'process.exit(0)',
    "require('node:fs').writeSync(3, '{}'); process.exit(0)",
  ])(
    'restores the install after an invalid successful child record: %s',
    (body) => {
      const { pkg, config } = installed();
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-protocol-${at}`, { body })}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('invalid record on side b (Swapped)');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(leftovers(pkg)).toEqual([]);
    }
  );

  it('refuses a repeated suite before staging', () => {
    const { pkg, config } = installed();
    const { status, stderr } = bench(
      {},
      'compare',
      'load,load',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-repeat')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('name each suite only once');
    expect(leftovers(pkg)).toEqual([]);
  });

  it.each([false, true])(
    'finds a parked install between renames, symlink: %s',
    (linked) => {
      const { pkg, config } = installed();
      const actual = linked ? join(tmp(), 'actual') : pkg;
      if (linked) {
        renameSync(pkg, actual);
        symlinkSync(actual, pkg, 'dir');
      }
      renameSync(actual, `${actual}.isomer-bench-installed`);
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-parked-${at}`)}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain(
        `move ${actual}.isomer-bench-installed back to ${actual}`
      );
      expect(versionOf(`${actual}.isomer-bench-installed`)).toBe('1.0.0');
    }
  );

  it('swaps a relative entry’s nested dependency and ignores an unused different version', () => {
    const { dir, pkg, config } = installed(['./nested-pack/index.cjs']);
    fixture(pkg, '0.5.0');
    const nested = join(dir, 'nested-pack/node_modules/fixture-pkg');
    fixture(nested, '1.0.0');
    dependency(nested, 'installed-dep');
    write(join(dir, 'nested-pack/index.cjs'), "require('fixture-pkg');");
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      './nested-pack/index.cjs',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-relative')}`
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('0.5.0');
    expect(versionOf(nested)).toBe('1.0.0');
  }, 60_000);

  it('applies a CommonJS alias only to swapped-side children', () => {
    const { pkg, config } = installed();
    write(
      join(pkg, 'node_modules/fixture-dep/alternate.js'),
      "module.exports = 'aliased-dep';"
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-alias-works')}`,
      '--alias',
      'fixture-dep=fixture-dep/alternate'
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 aliased-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it.each(['directory', 'tarball'])(
    'cleans %s staging interrupted by SIGTERM',
    (kind) => {
      const { pkg, config } = installed();
      const preload = join(tmp(), 'interrupt.cjs');
      write(
        preload,
        `const fs = require('node:fs/promises');
const cp = fs.cp;
fs.cp = async (...args) => {
  process.kill(process.pid, 'SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
  return cp(...args);
};`
      );
      const extractions = tmp();
      let other = build(`b-stage-interrupt-${kind}`);
      if (kind === 'tarball') {
        const into = tmp();
        cpSync(other, join(into, 'package'), { recursive: true });
        execFileSync('tar', [
          '-czf',
          join(into, 'candidate.tgz'),
          '-C',
          into,
          'package',
        ]);
        other = join(into, 'candidate.tgz');
      }
      const { status, stderr } = bench(
        { NODE_OPTIONS: `--require=${preload}`, TMPDIR: extractions },
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`
      );
      expect(status).toBe(143);
      expect(stderr).toContain('stopped by SIGTERM');
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(leftovers(pkg)).toEqual([]);
      expect(readdirSync(extractions)).toEqual([]);
    },
    60_000
  );

  it('removes a partial extraction when tar rejects an invalid archive', () => {
    const { pkg, config } = installed();
    const archive = join(tmp(), 'invalid.tgz');
    write(archive, 'not a tar archive');
    const temporary = tmp();
    const { status, stderr } = bench(
      { TMPDIR: temporary },
      'compare',
      'load',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${archive}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('tar extraction failed');
    expect(readdirSync(temporary)).toEqual([]);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(leftovers(pkg)).toEqual([]);
  });

  it('interrupts tar extraction and removes the partial directory', async () => {
    const { pkg, config } = installed();
    const temporary = tmp();
    const bin = tmp();
    const tar = join(bin, 'tar');
    write(
      tar,
      `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
fs.writeFileSync(path.join(process.argv.at(-1), 'partial'), 'partial extraction');
fs.appendFileSync(process.env.FIXTURE_LOG, 'extracting');
setInterval(() => {}, 1000);
`
    );
    chmodSync(tar, 0o755);
    const archive = join(tmp(), 'candidate.tgz');
    write(archive, 'fixture archive');
    const child = spawn(
      process.execPath,
      [
        RUN,
        'compare',
        'load',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${archive}`,
      ],
      {
        env: {
          ...process.env,
          FIXTURE_LOG: log,
          TMPDIR: temporary,
          PATH: `${bin}:${process.env.PATH}`,
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      }
    );
    const closed = new Promise<number | null>((resolve) =>
      child.once('close', resolve)
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await ready(child, log, 'extracting');
      child.kill('SIGTERM');
      const code = await Promise.race([
        closed,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('extraction ignored SIGTERM')),
            5_000
          );
        }),
      ]);
      expect(code).toBe(143);
      expect(readdirSync(temporary)).toEqual([]);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(leftovers(pkg)).toEqual([]);
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      await closed;
    }
  }, 30_000);

  it.each([false, true])(
    'refuses cyclic package symlinks, two links: %s',
    (two) => {
      const { pkg, config } = installed();
      rmSync(pkg, { recursive: true });
      symlinkSync(two ? 'other-link' : 'fixture-pkg', pkg, 'dir');
      if (two) {
        symlinkSync('fixture-pkg', join(dirname(pkg), 'other-link'), 'dir');
      }
      const { status, stderr } = cycleBench(
        'compare',
        'load',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-cycle-${at}`)}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('cyclic package symlink');
    },
    15_000
  );

  it.each(['staged', 'swapped', 'between-renames'])(
    'includes conditional recovery paths for a stale lock after %s',
    (state) => {
      const { pkg, config } = installed();
      const other = build(`b-stale-${state}`);
      mkdirSync(`${pkg}.isomer-bench-lock`);
      if (state === 'staged') {
        cpSync(other, `${pkg}.isomer-bench-swapped`, { recursive: true });
      } else {
        renameSync(pkg, `${pkg}.isomer-bench-installed`);
        cpSync(
          other,
          state === 'swapped' ? pkg : `${pkg}.isomer-bench-swapped`,
          { recursive: true }
        );
      }
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('locked by another compare');
      expect(stderr).toContain('Only after confirming its process has ended:');
      expect(stderr).toContain(`remove ${pkg}.isomer-bench-lock`);
      if (state !== 'staged') {
        expect(stderr).toContain(
          `move ${pkg}.isomer-bench-installed back to ${pkg}`
        );
        expect(versionOf(`${pkg}.isomer-bench-installed`)).toBe('1.0.0');
      } else {
        expect(versionOf(pkg)).toBe('1.0.0');
      }
      if (state === 'swapped') {
        expect(stderr).toContain(`remove ${pkg}, which holds the other build`);
      } else {
        expect(stderr).toContain(`remove ${pkg}.isomer-bench-swapped`);
      }
    }
  );

  it('discovers the Node entry when tsconfig maps a source-load specifier to built JavaScript', () => {
    const { dir, config, pkg } = installed(['fixture-entry'], {
      build: 'source',
    });
    write(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { 'fixture-entry': ['./mapped.js'] },
        },
      })
    );
    write(join(dir, 'mapped.js'), "module.exports = 'unused mapping';");
    write(
      join(dir, 'node_modules/fixture-entry/package.json'),
      '{"name":"fixture-entry","main":"index.js","dependencies":{"fixture-pkg":"*"}}'
    );
    write(
      join(dir, 'node_modules/fixture-entry/index.js'),
      "require('fixture-pkg');"
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-entry',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-mapped-built')}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it('leaves require-only host-provided size entries external', () => {
    const { dir, config, pkg } = installed(['react/only', 'fixture-pkg'], {
      nodeOnly: ['fixture-pkg'],
    });
    write(
      join(dir, 'node_modules/react/package.json'),
      '{"name":"react","exports":{"./only":{"require":"./only.cjs"}}}'
    );
    write(join(dir, 'node_modules/react/only.cjs'), 'module.exports = 1;');
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      'react/only,fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-host-only')}`
    );
    expect(status, stderr).toBe(0);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(leftovers(pkg)).toEqual([]);
  }, 60_000);

  it.each(['size', 'size,load'])(
    'honors peer externals per workload for %s',
    (suites) => {
      const { dir, config, pkg } = installed(['adapter-pkg'], {
        nodeOnly: ['adapter-pkg'],
      });
      write(
        join(dir, 'node_modules/adapter-pkg/package.json'),
        '{"name":"adapter-pkg","main":"index.js","peerDependencies":{"fixture-pkg":"*"}}'
      );
      write(
        join(dir, 'node_modules/adapter-pkg/index.js'),
        "module.exports = require('fixture-pkg');"
      );
      const { status, stderr } = bench(
        {},
        'compare',
        suites,
        '--runs',
        '1',
        '--scenarios',
        'adapter-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-peer-${at}`)}`
      );
      if (suites === 'size') {
        expect(status).toBe(1);
        expect(stderr).toContain('not installed for any config');
        expect(loaded()).toEqual(['']);
      } else {
        expect(status, stderr).toBe(0);
        expect(loaded()).toEqual([
          '1.0.0 installed-dep',
          '2.0.0 installed-dep',
        ]);
      }
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(leftovers(pkg)).toEqual([]);
    },
    60_000
  );

  it('reports an active lock before suggesting recovery of a live swapped copy', async () => {
    const { pkg, config } = installed();
    const other = build('b-live');
    const swap = await swapper([pkg], other);
    try {
      swap.use('b');
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('locked by another compare');
      expect(stderr).toContain('Only after confirming its process has ended');
      expect(stderr).toContain(
        `move ${pkg}.isomer-bench-installed back to ${pkg}`
      );
      expect(versionOf(pkg)).toBe('2.0.0');
    } finally {
      swap.restore();
    }
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(leftovers(pkg)).toEqual([]);
  });

  it.each(['load', 'size'])(
    'resolves extensionless TypeScript entries with esbuild for %s',
    (suite) => {
      const entry = './src/index';
      const { dir, pkg, config } = installed([entry], {
        build: 'source',
        nodeOnly: [entry],
      });
      write(
        join(dir, 'src/index.ts'),
        "import value from 'fixture-pkg'; export { value };"
      );
      const { status, stderr } = bench(
        {},
        'compare',
        suite,
        '--runs',
        '1',
        '--scenarios',
        entry,
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build(`b-typescript-${suite}`)}`
      );
      expect(status, stderr).toBe(0);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(leftovers(pkg)).toEqual([]);
      if (suite === 'load') {
        expect(loaded()).toEqual([
          '1.0.0 installed-dep',
          '2.0.0 installed-dep',
        ]);
      }
    },
    60_000
  );

  it('does not discover unrelated packages through a built-in entry', async () => {
    const roots = await workloadRoots(
      [
        {
          suiteName: 'load',
          picked: [{ spec: { base: cache, load: ['fs', 'node:fs'] } }],
        },
      ],
      [],
      cache,
      cache,
      'esbuild'
    );
    expect(installedCopies(roots, 'esbuild')).toEqual([]);
  });

  it('excludes harness dependencies when a suite has no selected rows', async () => {
    const roots = await workloadRoots(
      [{ suiteName: 'size', picked: [] }],
      [],
      cache,
      cache,
      'esbuild'
    );
    expect(installedCopies(roots, 'esbuild')).toEqual([]);
  });

  it.each(['load', 'size'])(
    'discovers esbuild used by the harness for %s',
    async (suiteName) => {
      const { dir } = installed();
      const harness = tmp();
      const esbuild = join(harness, 'node_modules/esbuild');
      write(join(harness, 'package.json'), '{"name":"fixture-harness"}');
      write(
        join(esbuild, 'package.json'),
        '{"name":"esbuild","version":"1.0.0","main":"index.js"}'
      );
      write(join(esbuild, 'index.js'), 'exports.version = "fixture";');
      write(join(harness, 'source.ts'), 'export const value: number = 1;');
      const spec =
        suiteName === 'load'
          ? { base: harness, load: [{ source: './source.ts' }] }
          : { base: dir, entry: 'fixture-pkg', nodeOnly: true };
      const roots = await workloadRoots(
        [{ suiteName, picked: [{ spec }] }],
        [],
        harness,
        harness,
        'esbuild'
      );
      expect(installedCopies(roots, 'esbuild')).toEqual([esbuild]);
    }
  );

  it('compares resolve-only charts without installing Takumi beside the config', () => {
    const dir = mkdtempSync(join(tmpdir(), 'isomer-resolve-only-'));
    try {
      const pkg = join(dir, 'node_modules/fixture-pkg');
      fixture(pkg, '1.0.0');
      dependency(pkg, 'installed-dep');
      for (const name of ['isomer-sdk', 'isomer-runtime']) {
        const into = join(dir, 'node_modules/@elastic', name);
        mkdirSync(dirname(into), { recursive: true });
        symlinkSync(
          realpathSync(join(dirname(cache), '@elastic', name)),
          into,
          'dir'
        );
      }
      const realCharts = createRequire(import.meta.url).resolve(
        '@elastic/isomer-primitives-charts'
      );
      const charts = join(
        dir,
        'node_modules/@elastic/isomer-primitives-charts'
      );
      write(
        join(charts, 'package.json'),
        '{"name":"@elastic/isomer-primitives-charts","version":"1.0.0","main":"index.cjs","dependencies":{"fixture-pkg":"*"}}'
      );
      write(
        join(charts, 'resolve.js'),
        `module.exports = require(${JSON.stringify(createRequire(import.meta.url).resolve('@elastic/isomer-primitives-charts/resolve'))});`
      );
      write(
        join(charts, 'index.cjs'),
        `require('fixture-pkg'); module.exports = require(${JSON.stringify(realCharts)});`
      );
      const isolatedEnv = { ...process.env, NODE_PATH: '' };
      const probe = spawnSync(
        process.execPath,
        ['-e', "require.resolve('@elastic/isomer-image-takumi')"],
        { cwd: dir, env: isolatedEnv, encoding: 'utf8' }
      );
      expect(probe.status).not.toBe(0);
      const config = join(dir, 'isomer-bench.config.cjs');
      write(
        config,
        "module.exports = { name: 'outside', entries: ['fixture-pkg'], charts: {} };"
      );
      const { status, stderr } = bench(
        { NODE_PATH: '' },
        'compare',
        'charts',
        '--runs',
        '1',
        '--scenarios',
        'outside:resolve',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${build('b-without-takumi')}`
      );
      expect(status, stderr).toBe(0);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('swaps the copy a dependency resolves, not only what a config resolves', () => {
    const { dir, config } = installed(['consumer-pkg']);
    // Nested under its consumer, so it doesn't resolve from the config's directory.
    const nested = join(
      dir,
      'node_modules/consumer-pkg/node_modules/fixture-pkg'
    );
    write(
      join(dir, 'node_modules/consumer-pkg/package.json'),
      '{"name":"consumer-pkg","version":"1.0.0","dependencies":{"fixture-pkg":"*"}}'
    );
    write(
      join(dir, 'node_modules/consumer-pkg/index.js'),
      "require('fixture-pkg');"
    );
    rmSync(join(dir, 'node_modules/fixture-pkg'), { recursive: true });
    fixture(nested, '1.0.0');
    dependency(nested, 'installed-dep');
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'consumer-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-nested')}`
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
    expect(versionOf(nested)).toBe('1.0.0');
  }, 60_000);

  it('prepares each side against its own build', () => {
    const { dir, config } = installed(['fixture-src'], { build: 'source' });
    write(
      join(dir, 'node_modules/fixture-src/package.json'),
      '{"name":"fixture-src","version":"1.0.0","main":"index.ts","dependencies":{"fixture-pkg":"*"}}'
    );
    write(
      join(dir, 'node_modules/fixture-src/index.ts'),
      "import 'fixture-pkg';\nexport const loaded: boolean = true;\n"
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-src',
      '--config',
      config,
      '--swap',
      // Its entry moved, so a bundle prepared against the installed build can't load it.
      `fixture-pkg=${build('b-moved', { main: 'lib/main.js' })}`
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '2.0.0 installed-dep']);
  }, 60_000);

  it('refuses configs that load different installed versions', () => {
    const first = installed();
    const second = installed(['fixture-pkg/sub']);
    write(join(second.pkg, 'sub.js'), '');
    fixture(second.pkg, '1.5.0');
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--config',
      first.config,
      '--config',
      second.config,
      '--swap',
      `fixture-pkg=${build('b-mixed')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('the suites load different versions of it');
    expect(stderr).toContain(`1.5.0 at`);
    expect(leftovers(first.pkg)).toEqual([]);
  }, 60_000);

  it('refuses two scenarios of one name without --scenarios', () => {
    const first = installed();
    const second = installed();
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--config',
      first.config,
      '--config',
      second.config,
      '--swap',
      `fixture-pkg=${build('b-twice')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('two scenarios are named fixture-pkg');
  }, 120_000);

  it('compares import-only packages through the size suite', () => {
    const { pkg, config } = installed(['fixture-pkg'], {
      nodeOnly: ['fixture-pkg'],
    });
    const other = build('b-import-only');
    for (const [dir, version, value] of [
      [pkg, '1.0.0', '1'],
      [other, '2.0.0', JSON.stringify('candidate contains more bytes')],
    ]) {
      write(
        join(dir!, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version,
          type: 'module',
          exports: { import: './index.mjs' },
        })
      );
      write(join(dir!, 'index.mjs'), `export const value = ${value};`);
    }
    const { status, stderr, stdout } = bench(
      {},
      'compare',
      'size',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${other}`,
      '--json'
    );
    expect(status, stderr).toBe(0);
    const result = JSON.parse(stdout) as {
      suites: {
        comparison: Record<string, Record<string, { delta: number }>>;
      }[];
    };
    expect(
      result.suites[0]?.comparison['fixture-pkg']?.nodeKb?.delta
    ).toBeGreaterThan(0);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(leftovers(pkg)).toEqual([]);
  }, 60_000);

  it('refuses --alias for a suite esbuild resolves', () => {
    const { config } = installed();
    const { status, stderr } = bench(
      {},
      'compare',
      'size',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-alias')}`,
      '--alias',
      'fixture-dep=fixture-pkg'
    );
    expect(status).toBe(1);
    expect(stderr).toContain("not size's esbuild bundles");
  }, 120_000);

  it('removes a tarball it extracted when the build is of another package', () => {
    const into = tmp();
    write(join(into, 'package/package.json'), '{"name":"not-fixture"}');
    execFileSync('tar', ['-czf', join(into, 'b.tgz'), '-C', into, 'package']);
    const { config } = installed();
    const extractions = tmp();
    const { status, stderr } = bench(
      { TMPDIR: extractions },
      'compare',
      'load',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${join(into, 'b.tgz')}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('that build is not-fixture');
    expect(readdirSync(extractions)).toEqual([]);
  });
});

describe('drawing parity through compare', () => {
  const realCharts = createRequire(import.meta.url).resolve(
    '@elastic/isomer-primitives-charts'
  );
  const engine = (dir: string, version: string, behavior: string) => {
    fixture(dir, version, {
      body: `const React = require('react');
exports.createRenderers = () => [{
  id: 'fixture', environments: ['node'], sized: true,
  supports: () => ${behavior === 'unsupported' ? 'false' : 'true'},
  render: () => { ${behavior === 'skip' ? 'return null;' : behavior === 'component-empty' ? 'return React.createElement(() => null);' : behavior === 'throw' ? "throw 'draw failed';" : behavior === 'empty-array' ? 'return [];' : behavior === 'empty-string' ? "return '';" : `return React.createElement('div', {style: {width: 20, height: 20, background: '${behavior}'}}, '${behavior}');`} }
}];`,
    });
  };

  const examplePack = (dir: string, definitions: string, setup = '') => {
    const charts = join(dir, 'node_modules/@elastic/isomer-primitives-charts');
    write(
      join(charts, 'package.json'),
      '{"name":"@elastic/isomer-primitives-charts","version":"1.0.0","main":"index.cjs"}'
    );
    write(
      join(charts, 'index.cjs'),
      `const real = require(${JSON.stringify(realCharts)});
${setup}
module.exports = { ...real, createChartsPack: (options) => {
  const pack = real.createChartsPack(options);
  return { ...pack, primitives: pack.primitives.map((definition) => ({
    ...definition, examples: ${definitions},
  })) };
}};`
    );
  };

  it('transfers a corpus larger than a Linux argument and removes its temporary file', () => {
    const { dir, pkg, config } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    engine(pkg, '1.0.0', 'red');
    write(join(dir, 'engine.cjs'), "module.exports = require('fixture-pkg');");
    const rows = Array.from({ length: 12_000 }, (_, index) => [
      index * 3_600_000,
      index,
    ]);
    expect(Buffer.byteLength(JSON.stringify(rows))).toBeGreaterThan(128 * 1024);
    examplePack(
      dir,
      "definition.type === 'xyChart' ? [large] : []",
      `const node = real.xyChartExamples[0].node;
const large = { ...node, data: { ...node.data, rows: ${JSON.stringify(rows)} } };`
    );
    const other = build('b-large-corpus');
    engine(other, '2.0.0', 'red');
    const temporary = tmp();
    const { status, stderr, stdout } = bench(
      { TMPDIR: temporary },
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${other}`
    );
    expect(status, stderr).toBe(0);
    expect(stdout).toContain('2 engine-drawn examples');
    expect(readdirSync(temporary)).toEqual([]);
    expect(versionOf(pkg)).toBe('1.0.0');
  }, 60_000);

  it.each(['red', 'skip'])(
    'checks charts in open sections with a %s engine and exempts collapsed sections',
    (behavior) => {
      const { dir, pkg, config } = installed(['fixture-pkg'], {
        charts: { engine: './engine.cjs' },
      });
      engine(pkg, '1.0.0', behavior);
      write(
        join(dir, 'engine.cjs'),
        "module.exports = require('fixture-pkg');"
      );
      examplePack(
        dir,
        "definition.type === 'grid' ? [grid] : []",
        `const node = real.xyChartExamples[0].node;
const panel = { x: 0, y: 0, w: 48, h: 6, node };
const grid = { type: 'grid', panels: [], sections: [
  { id: 'open', title: 'Open', y: 0, panels: [panel] },
  { id: 'closed', title: 'Closed', y: 10, collapsed: true, panels: [panel] },
] };`
      );
      const other = build(`b-sections-${behavior}`);
      engine(other, '2.0.0', behavior);
      const temporary = tmp();
      const { status, stderr, stdout } = bench(
        { TMPDIR: temporary },
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`
      );
      expect(status, stderr).toBe(behavior === 'red' ? 0 : 1);
      if (behavior === 'red') {
        expect(stdout).toContain('2 engine-drawn examples');
      } else {
        expect(stdout).toContain(
          ':grid#0 light: failed with Installed: the engine drew nothing for 1'
        );
        expect(stdout).toContain('failed with Swapped');
        expect(stdout).toContain('2 of 2 examples differ');
      }
      expect(readdirSync(temporary)).toEqual([]);
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each([
    ['root', 'react', 0],
    ['root', 'snapshot', 1],
    ['panel', 'react', 0],
    ['panel', 'snapshot', 1],
    ['section', 'react', 0],
    ['section', 'snapshot', 1],
  ] as const)(
    'honors %s visibility for %s-only charts',
    (placement, surface, expectedStatus) => {
      const { dir, pkg, config } = installed(['fixture-pkg'], {
        charts: { engine: './engine.cjs' },
      });
      engine(pkg, '1.0.0', 'skip');
      write(
        join(dir, 'engine.cjs'),
        "module.exports = require('fixture-pkg');"
      );
      examplePack(
        dir,
        'definition.type === example.type ? [example] : []',
        `
const node = { ...real.xyChartExamples[0].node, surfaces: [${JSON.stringify(surface)}] };
const panel = { x: 0, y: 0, w: 48, h: 6, node };
const example = ${JSON.stringify(placement)} === 'root' ? node : {
  type: 'grid', panels: ${JSON.stringify(placement)} === 'panel' ? [panel] : [],
  sections: ${JSON.stringify(placement)} === 'section' ? [{ id: 'open', title: 'Open', y: 0, panels: [panel] }] : [],
};`
      );
      const other = build(`b-visible-${at}`);
      engine(other, '2.0.0', 'skip');
      const { status, stderr, stdout } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`
      );
      expect(status, stderr).toBe(expectedStatus);
      if (expectedStatus === 0) {
        expect(stdout).toContain('0 engine-drawn examples');
      } else {
        expect(stdout).toContain('the engine drew nothing for 1');
      }
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it.each(['null', "[{ id: 'open', title: 'Open', y: 0 }]"])(
    'reports invalid grid sections per example before assigning IDs: %s',
    (sections) => {
      const { dir, pkg, config } = installed(['fixture-pkg'], {
        charts: { engine: './engine.cjs' },
      });
      engine(pkg, '1.0.0', 'red');
      write(
        join(dir, 'engine.cjs'),
        "module.exports = require('fixture-pkg');"
      );
      examplePack(
        dir,
        "definition.type === 'grid' ? [{ type: 'grid', panels: [], sections: invalid }] : []",
        `const invalid = ${sections};`
      );
      const other = build(`b-invalid-${at}`);
      engine(other, '2.0.0', 'red');
      const { status, stdout } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`
      );
      expect(status).toBe(1);
      expect(stdout).toContain(':grid#0 light: failed with Installed:');
      expect(stdout).toContain('sections');
      expect(stdout).toContain('failed with Swapped:');
      expect(stdout).toContain('2 of 2 examples differ');
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it('preserves task boundaries between coverage snapshots', () => {
    const { dir, config, pkg } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    const candidate = build('b-task-state');
    for (const [path, version] of [
      [pkg, '1.0.0'],
      [candidate, '2.0.0'],
    ] as const) {
      fixture(path, version, {
        body: `const React = require('react');
exports.createRenderers = () => {
  let active = false;
  return [{id:'task-state',environments:['node'],sized:true,supports:()=>true,render:()=>{
    if (active) return null;
    active = true;
    queueMicrotask(() => { active = false; });
    return React.createElement('b', null, 'chart');
  }}];
};`,
      });
    }
    write(join(dir, 'engine.cjs'), "module.exports = require('fixture-pkg');");
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
  }, 60_000);

  it('refuses an unused target before timing when an engine is configured', () => {
    const { dir, config, pkg } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    engine(pkg, '1.0.0', 'red');
    write(join(dir, 'engine.cjs'), "module.exports = require('fixture-pkg');");
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const candidate = join(tmp(), 'unused');
    write(
      join(candidate, 'package.json'),
      '{"name":"unused-pkg","version":"2.0.0","main":"index.js"}'
    );
    write(join(candidate, 'index.js'), 'module.exports = {};');
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `unused-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('not installed for any config');
    expect(loaded()).toEqual(['']);
  }, 60_000);

  it.each([
    'null-prototype',
    'throwing-getter',
    'cycle',
    'inherited-message',
    'own-message',
    'dom-message',
    'revoked-errors',
    'sparse-errors',
    'single-read-message',
  ])(
    'preserves parity failures with %s causes',
    (kind) => {
      const { dir, config, pkg } = installed(['fixture-pkg'], {
        charts: { engine: './engine.cjs' },
      });
      const candidate = build(`b-unreadable-cause-${kind}`);
      const messageLog = join(tmp(), 'message-reads');
      write(messageLog, '');
      const setups: Record<string, string> = {
        'single-read-message': `Object.defineProperty(error,'message',{get(){require('node:fs').appendFileSync(${JSON.stringify(messageLog)},'x');return 'single read message';}});`,
        'null-prototype': 'error.cause=Object.create(null);',
        'throwing-getter':
          "Object.defineProperty(error,'cause',{get(){throw Error('unreadable cause');}});",
        cycle: 'error.cause=error;',
        'inherited-message':
          "delete error.message;Object.setPrototypeOf(error,Object.create(Error.prototype,{message:{get(){return 'getter drawing failed';}}}));",
        'own-message':
          "Object.defineProperty(error,'message',{get(){return 'own drawing failed';}});",
        'revoked-errors':
          'const {proxy,revoke}=Proxy.revocable([],{});revoke();error.errors=proxy;',
        'sparse-errors':
          "error.errors=[];error.errors.length=4294967295;error.errors[4294967294]=Error('sparse cause');",
      };
      for (const [path, version] of [
        [pkg, '1.0.0'],
        [candidate, '2.0.0'],
      ] as const) {
        engine(path, version, kind === 'single-read-message' ? 'red' : 'throw');
        const file = join(path, 'index.js');
        const declaration =
          kind === 'dom-message'
            ? "new DOMException('DOM drawing failed')"
            : "new Error('draw failed')";
        const failure = `const error=${declaration};${setups[kind] ?? ''}throw error;`;
        const source = readFileSync(file, 'utf8');
        write(
          file,
          kind === 'single-read-message'
            ? `${source}\nexports.stylesheet=()=>{${failure}};`
            : source.replace("throw 'draw failed';", failure)
        );
      }
      write(join(dir, 'engine.cjs'), `module.exports=require('fixture-pkg');`);
      examplePack(
        dir,
        "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
      );
      const { status, stderr, stdout } = spawnSync(
        process.execPath,
        [
          RUN,
          'compare',
          'load',
          '--runs',
          '1',
          '--scenarios',
          'fixture-pkg',
          '--config',
          config,
          '--swap',
          `fixture-pkg=${candidate}`,
        ],
        {
          encoding: 'utf8',
          timeout: 25_000,
          env: { ...process.env, FIXTURE_LOG: log },
        }
      );
      expect(status, stderr).toBe(1);
      expect(stderr).toContain('examples drew differently');
      expect(stderr).not.toContain('failed on side');
      const messages: Record<string, string> = {
        'inherited-message': 'getter drawing failed',
        'own-message': 'own drawing failed',
        'dom-message': 'DOM drawing failed',
        'single-read-message': 'single read message',
      };
      expect(stdout).toContain(messages[kind] ?? 'draw failed');
      if (kind === 'single-read-message') {
        expect(readFileSync(messageLog, 'utf8')).toBe('xxxxxxxx');
      }
      expect(versionOf(pkg)).toBe('1.0.0');
    },
    60_000
  );

  it('keeps unrelated optional hints out of failed parity examples', () => {
    const { dir, config, pkg } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    engine(pkg, '1.0.0', 'throw');
    const helper = join(dir, 'helper');
    const nested = join(helper, 'node_modules/fixture-pkg');
    fixture(nested, '0.5.0');
    write(
      join(nested, 'package.json'),
      '{"name":"fixture-pkg","version":"0.5.0","exports":{".":"./index.js"}}'
    );
    write(
      join(helper, 'index.cjs'),
      `try {require('fixture-pkg/optional');} catch {}`
    );
    write(
      join(dir, 'engine.cjs'),
      `const backend=require('fixture-pkg');exports.createRenderers=()=>backend.createRenderers().map(renderer=>({...renderer,render:()=>{require('./helper/index.cjs');return renderer.render();}}));`
    );
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const candidate = build('b-parity-unrelated-hints');
    engine(candidate, '2.0.0', 'throw');
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status).toBe(1);
    expect(stderr).toContain('examples drew differently');
    expect(stderr).not.toContain('different versions');
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(versionOf(nested)).toBe('0.5.0');
  }, 60_000);

  it.each([false, true])(
    'uses failed parity hints with wrapped cause=%s',
    (wrapped) => {
      const { dir, config, pkg } = installed(['fixture-pkg'], {
        charts: { engine: './engine.cjs' },
      });
      engine(pkg, '1.0.0', 'red');
      const helper = join(dir, 'helper');
      const nested = join(helper, 'node_modules/fixture-pkg');
      engine(nested, '1.0.0', 'red');
      dependency(nested, 'nested-dep');
      write(
        join(nested, 'package.json'),
        '{"name":"fixture-pkg","version":"1.0.0","exports":{".":"./index.js"}}'
      );
      write(
        join(helper, 'index.cjs'),
        `exports.draw = () => {try {return require('fixture-pkg/new').createRenderers()[0].render();} catch(cause) {throw ${wrapped ? "new Error('Could not draw chart', {cause})" : 'cause'};}};`
      );
      write(
        join(dir, 'engine.cjs'),
        `const helper = require('./helper/index.cjs');exports.createRenderers = () => [{id:'lazy',environments:['node'],sized:true,supports:()=>true,render:()=>process.env.ISOMER_BENCH_ALIAS ? helper.draw() : require('fixture-pkg').createRenderers()[0].render()}];`
      );
      examplePack(
        dir,
        "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
      );
      const candidate = build(`b-parity-new-export-${wrapped}`);
      engine(candidate, '2.0.0', 'red');
      write(
        join(candidate, 'package.json'),
        '{"name":"fixture-pkg","version":"2.0.0","exports":{".":"./index.js","./new":"./new.js"}}'
      );
      write(
        join(candidate, 'new.js'),
        `module.exports = require('./index.js');`
      );
      const { status, stderr } = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--alias',
        'unused=unused',
        '--swap',
        `fixture-pkg=${candidate}`
      );
      expect(status, stderr).toBe(0);
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(versionOf(nested)).toBe('1.0.0');
    },
    60_000
  );

  it('discovers parity-only copies before collecting measured rounds', () => {
    const { dir, config } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    const backend = join(dir, 'node_modules/backend-pkg');
    engine(backend, '1.0.0', 'red');
    dependency(backend, 'backend-dep');
    write(
      join(backend, 'package.json'),
      '{"name":"backend-pkg","version":"1.0.0","main":"index.js"}'
    );
    write(
      join(dir, 'engine.cjs'),
      "exports.createRenderers = () => require('backend-pkg').createRenderers();"
    );
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const candidate = build('b-parity-only');
    engine(candidate, '2.0.0', 'red');
    write(
      join(candidate, 'package.json'),
      '{"name":"backend-pkg","version":"2.0.0","main":"index.js"}'
    );
    const { status, stderr } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `backend-pkg=${candidate}`
    );
    expect(status, stderr).toBe(0);
    expect(loaded()).toEqual(['1.0.0 installed-dep', '1.0.0 installed-dep']);
    expect(versionOf(backend)).toBe('1.0.0');
  }, 60_000);

  it('isolates coverage from module-level renderer factory state', () => {
    const { dir, config, pkg } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    const candidate = build('b-module-state');
    for (const [path, version] of [
      [pkg, '1.0.0'],
      [candidate, '2.0.0'],
    ] as const) {
      fixture(path, version, {
        body: `const React = require('react');
let factories = 0;
exports.createRenderers = () => {
  const active = ++factories > 1;
  return [{id:'module-state',environments:['node'],sized:true,supports:()=>true,render:()=>active ? React.createElement('b', null, 'chart') : null}];
};`,
      });
    }
    write(join(dir, 'engine.cjs'), "module.exports = require('fixture-pkg');");
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const { status, stderr, stdout } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(1);
    expect(stdout).toContain('engine drew nothing');
  }, 60_000);

  it('checks first-render coverage with independent renderer instances', () => {
    const { dir, config, pkg } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    const candidate = build('b-initially-empty');
    for (const [path, version] of [
      [pkg, '1.0.0'],
      [candidate, '2.0.0'],
    ] as const) {
      fixture(path, version, {
        body: `const React = require('react');
exports.createRenderers = () => {
  let calls = 0;
  return [{ id: 'first-empty', environments: ['node'], sized: true, supports: () => true,
    render: () => calls++ === 0 ? null : React.createElement('b', null, 'chart') }];
};`,
      });
    }
    write(join(dir, 'engine.cjs'), "module.exports = require('fixture-pkg');");
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const { status, stderr, stdout } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`
    );
    expect(status, stderr).toBe(1);
    expect(stdout).toContain('engine drew nothing');
  }, 60_000);

  it('hashes the ordinary snapshot when engine components use React IDs', () => {
    const { dir, config, pkg } = installed(['fixture-pkg'], {
      name: 'ids',
      charts: { engine: './engine.cjs' },
    });
    const candidate = build('b-react-ids');
    for (const [path, version] of [
      [pkg, '1.0.0'],
      [candidate, '2.0.0'],
    ] as const) {
      fixture(path, version, {
        body: `const React = require('react');
const Chart = () => React.createElement('b', { id: React.useId() }, 'chart');
exports.createRenderers = () => [{ id: 'ids', environments: ['node'], sized: true, supports: () => true, render: () => React.createElement(Chart) }];`,
      });
    }
    write(join(dir, 'engine.cjs'), "module.exports = require('fixture-pkg');");
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const expected = spawnSync(
      process.execPath,
      [
        '-e',
        `
const {createRequire} = require('node:module');
const req = createRequire(${JSON.stringify(join(dir, 'noop.cjs'))});
const {createIsomerRuntime} = req('@elastic/isomer-runtime');
const {createChartsPack,chartsFrame,xyChartExamples} = req('@elastic/isomer-primitives-charts');
const runtime = createIsomerRuntime({packs:[createChartsPack({sceneRenderers:req('./engine.cjs').createRenderers()})],frames:{charts:chartsFrame}});
const validation = runtime.validate({type:'view',body:[xyChartExamples[0].node]});
const input=runtime.surfaces.snapshot.render({...validation.composition,body:[{...validation.composition.body[0],id:'chart'}]},{theme:'light'});
process.stdout.write(require('node:crypto').createHash('sha256').update(input.html+'\\n'+input.css).digest('hex'));
`,
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, FIXTURE_LOG: log, NODE_ENV: 'production' },
      }
    );
    expect(expected.status, expected.stderr).toBe(0);
    const { status, stderr, stdout } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${candidate}`,
      '--json'
    );
    expect(status, stderr).toBe(0);
    const result = JSON.parse(stdout) as {
      parity: { drawn: { a: Record<string, { markup: string }> } };
    };
    expect(result.parity.drawn.a['ids:xyChart#0 light']?.markup).toBe(
      expected.stdout
    );
  }, 60_000);

  it('accepts an absolute engine path for parity', () => {
    const { dir, config, pkg } = installed();
    engine(pkg, '1.0.0', 'red');
    const adapter = join(dir, 'engine.cjs');
    write(adapter, "module.exports = require('fixture-pkg');");
    write(
      config,
      `module.exports = ${JSON.stringify({
        name: 'prepare',
        entries: ['fixture-pkg'],
        charts: { engine: adapter },
      })};`
    );
    examplePack(
      dir,
      "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
    );
    const other = build('b-absolute');
    engine(other, '2.0.0', 'red');
    const { status, stderr, stdout } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--alias',
      'fixture-dep=fixture-dep',
      '--swap',
      `fixture-pkg=${other}`
    );
    expect(status, stderr).toBe(0);
    expect(stdout).toContain('2 engine-drawn examples');
  }, 60_000);

  it.each([true, false])(
    'requires distinct engine config names, duplicate: %s',
    (duplicate) => {
      const first = installed(['fixture-pkg/one'], {
        name: 'engine-one',
        charts: { engine: './engine.cjs' },
        nodeOnly: ['fixture-pkg/one'],
      });
      const second = installed(['fixture-pkg/two'], {
        name: duplicate ? 'engine-one' : 'engine-two',
        charts: { engine: './engine.cjs' },
        nodeOnly: ['fixture-pkg/two'],
      });
      for (const [index, each] of [first, second].entries()) {
        engine(each.pkg, '1.0.0', 'red');
        write(
          join(each.pkg, index === 0 ? 'one.js' : 'two.js'),
          "module.exports = require('./index.js');"
        );
        write(
          join(each.dir, 'engine.cjs'),
          "module.exports = require('fixture-pkg');"
        );
        examplePack(
          each.dir,
          "definition.type === 'xyChart' ? definition.examples.slice(0, 1) : []"
        );
      }
      const other = build(`b-names-${at}`);
      engine(other, '2.0.0', 'red');
      for (const subpath of ['one.js', 'two.js']) {
        write(join(other, subpath), "module.exports = require('./index.js');");
      }
      const { status, stderr, stdout } = bench(
        {},
        'compare',
        'size',
        '--scenarios',
        'fixture-pkg/one,fixture-pkg/two',
        '--config',
        first.config,
        '--config',
        second.config,
        '--swap',
        `fixture-pkg=${other}`,
        '--json'
      );
      if (duplicate) {
        expect(status).toBe(1);
        expect(stderr).toContain('duplicate engine config name engine-one');
      } else {
        expect(status, stderr).toBe(0);
        expect(
          (JSON.parse(stdout) as { parity: { examples: number } }).parity
            .examples
        ).toBe(4);
      }
      expect(versionOf(first.pkg)).toBe('1.0.0');
      expect(versionOf(second.pkg)).toBe('1.0.0');
    },
    60_000
  );

  it('draws one installed corpus when the candidate changes its example inputs', () => {
    const { dir, pkg, config } = installed(['fixture-pkg'], {
      charts: { engine: './engine.cjs' },
    });
    engine(pkg, '1.0.0', 'red');
    write(
      join(dir, 'engine.cjs'),
      `const React = require('react');
const engine = require('fixture-pkg');
exports.createRenderers = () => engine.createRenderers().map((renderer) => ({
  ...renderer, render: (scene) => React.createElement('div', null, JSON.stringify(scene)),
}));`
    );
    const implementation = join(dir, 'charts-implementation');
    cpSync(dirname(dirname(realCharts)), implementation, { recursive: true });
    write(
      join(implementation, 'package.json'),
      '{"name":"fixture-charts-implementation","main":"index.js"}'
    );
    const proxy = (into: string, index: number) => {
      write(
        join(into, 'package.json'),
        JSON.stringify({
          name: '@elastic/isomer-primitives-charts',
          version: '1.0.0',
          main: 'index.cjs',
        })
      );
      write(
        join(into, 'index.cjs'),
        `const real = require(${JSON.stringify(join(implementation, 'entries/index.js'))});
module.exports = { ...real, createChartsPack: (options) => {
  const pack = real.createChartsPack(options);
  return { ...pack, primitives: pack.primitives.map((definition) => ({
    ...definition,
    examples: definition.type === 'xyChart' ? definition.examples.slice(${index}, ${index + 1}) : [],
  })) };
}};`
      );
    };
    const charts = join(dir, 'node_modules/@elastic/isomer-primitives-charts');
    proxy(charts, 0);
    const other = join(tmp(), 'charts');
    proxy(other, 1);
    const { status, stderr, stdout } = bench(
      {},
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `@elastic/isomer-primitives-charts=${other}`
    );
    expect(status, stderr).toBe(0);
    expect(stdout).toContain('2 engine-drawn examples');
    expect(leftovers(charts)).toEqual([]);
  }, 60_000);

  it.each([
    ['red', 0, ''],
    ['blue', 1, 'markup and PNG differ'],
    ['skip', 1, 'engine drew nothing'],
    ['throw', 1, 'draw failed'],
    ['empty-array', 1, 'engine drew nothing'],
    ['empty-string', 1, 'engine drew nothing'],
    ['component-empty', 1, 'engine drew nothing'],
    ['unsupported', 0, ''],
  ] as const)(
    'checks real snapshot and PNG output with a %s engine',
    (behavior, status, reason) => {
      const { dir, pkg, config } = installed(['fixture-pkg'], {
        charts: { engine: './engine.cjs' },
      });
      engine(
        pkg,
        '1.0.0',
        behavior === 'throw' ||
          behavior.startsWith('empty-') ||
          behavior === 'component-empty' ||
          behavior === 'unsupported'
          ? behavior
          : 'red'
      );
      write(
        join(dir, 'engine.cjs'),
        "module.exports = require('fixture-pkg');"
      );
      const charts = join(
        dir,
        'node_modules/@elastic/isomer-primitives-charts'
      );
      write(
        join(charts, 'package.json'),
        JSON.stringify({
          name: '@elastic/isomer-primitives-charts',
          version: '1.0.0',
          main: 'index.cjs',
        })
      );
      write(
        join(charts, 'index.cjs'),
        `const real = require(${JSON.stringify(realCharts)});
module.exports = { ...real, createChartsPack: (options) => {
  const pack = real.createChartsPack(options);
  return { ...pack, primitives: pack.primitives.map((definition) => ({
    ...definition,
    examples: definition.type === 'xyChart' || definition.type === 'unsupported' ? definition.examples.slice(0, 1) : [],
  })) };
}};`
      );
      const other = build(`parity-${behavior}`);
      engine(other, '2.0.0', behavior);
      const result = join(tmp(), 'result.json');
      const run = bench(
        {},
        'compare',
        'load',
        '--runs',
        '1',
        '--scenarios',
        'fixture-pkg',
        '--config',
        config,
        '--swap',
        `fixture-pkg=${other}`,
        '--write',
        result
      );
      expect(run.status, run.stderr).toBe(status);
      const { parity } = JSON.parse(readFileSync(result, 'utf8')) as {
        parity: {
          examples: number;
          engineExamples: number;
          fallbackExamples: number;
          problems: string[];
        };
      };
      expect(parity.examples).toBe(4);
      if (status === 0) {
        expect(parity).toMatchObject({
          engineExamples: behavior === 'unsupported' ? 0 : 2,
          fallbackExamples: behavior === 'unsupported' ? 4 : 2,
          problems: [],
        });
        expect(run.stdout).toContain(
          `${behavior === 'unsupported' ? 0 : 2} engine-drawn examples`
        );
      } else {
        expect(parity.problems).toHaveLength(2);
        expect(parity.problems[0]).toContain(':xyChart#0');
        expect(
          parity.problems.every((problem) => problem.includes(reason))
        ).toBe(true);
        expect(run.stdout).toContain('2 of 4 examples differ');
        if (behavior === 'throw') {
          expect(parity.problems[0]).toContain('failed with Installed');
          expect(parity.problems[0]).toContain('failed with Swapped');
        }
      }
      expect(versionOf(pkg)).toBe('1.0.0');
      expect(leftovers(pkg)).toEqual([]);
    },
    60_000
  );
});

describe('swapper', () => {
  const pair = () => {
    const dir = tmp();
    const copies = ['one', 'two'].map((each) => {
      const pkg = join(dir, each);
      fixture(pkg, '1.0.0');
      return pkg;
    });
    const other = join(dir, 'other');
    fixture(other, '2.0.0');
    return { copies, other };
  };

  it('undoes every rename when a swap fails part way', async () => {
    const { copies, other } = pair();
    const swap = await swapper(copies, other);
    rmSync(`${copies[1]}.isomer-bench-swapped`, { recursive: true });
    expect(() => swap.use('b')).toThrow();
    expect(() => swap.restore()).not.toThrow();
    expect(copies.map(versionOf)).toEqual(['1.0.0', '1.0.0']);
    expect(copies.flatMap(leftovers)).toEqual([]);
  });

  it('refuses an overlapping swap without touching the active run', async () => {
    const { copies, other } = pair();
    const swap = await swapper(copies, other);
    try {
      swap.use('b');
      await expect(swapper(copies, other)).rejects.toThrow(
        'locked by another compare'
      );
      expect(copies.map(versionOf)).toEqual(['2.0.0', '2.0.0']);
    } finally {
      swap.restore();
    }
    expect(copies.map(versionOf)).toEqual(['1.0.0', '1.0.0']);
    expect(copies.flatMap(leftovers)).toEqual([]);
  });

  it('cleans staging and releases every lock when staging fails', async () => {
    const { copies } = pair();
    await expect(swapper(copies, join(tmp(), 'missing'))).rejects.toThrow();
    expect(copies.map(versionOf)).toEqual(['1.0.0', '1.0.0']);
    expect(copies.flatMap(leftovers)).toEqual([]);
  });
});
