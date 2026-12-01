/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

const RUN = fileURLToPath(new URL('../cli/run.cjs', import.meta.url));
const { swapper } = createRequire(import.meta.url)('../cli/compare.cjs') as {
  swapper: (
    installed: string[],
    other: string
  ) => { use: (side: 'a' | 'b') => void; restore: () => void };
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
    `require('node:fs').appendFileSync(process.env.FIXTURE_LOG, ${JSON.stringify(label)} + ' ' + require('fixture-dep') + '\\n');\n${body}`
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

describe('bench compare with two builds', () => {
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
      body: 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);',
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
      { env: { ...process.env, FIXTURE_LOG: log }, stdio: 'ignore' }
    );
    const exited = new Promise<number | null>((resolve) =>
      child.on('exit', (code) => resolve(code))
    );
    while (!readFileSync(log, 'utf8').includes('2.0.0')) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const killed = Date.now();
    child.kill('SIGTERM');
    expect(await exited).toBe(143);
    expect(Date.now() - killed).toBeLessThan(10_000);
    expect(versionOf(pkg)).toBe('1.0.0');
    expect(leftovers(pkg)).toEqual([]);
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
    const second = installed(['other-entry']);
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
  });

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

  it('undoes every rename when a swap fails part way', () => {
    const { copies, other } = pair();
    const swap = swapper(copies, other);
    rmSync(`${copies[1]}.isomer-bench-swapped`, { recursive: true });
    expect(() => swap.use('b')).toThrow();
    expect(() => swap.restore()).not.toThrow();
    expect(copies.map(versionOf)).toEqual(['1.0.0', '1.0.0']);
    expect(copies.flatMap(leftovers)).toEqual([]);
  });

  it('says how to recover a copy left with the other build in place', () => {
    const { copies, other } = pair();
    swapper(copies, other).use('b');
    const [dir] = copies;
    expect(() => swapper(copies, other)).toThrow(
      `remove ${dir}, which holds the other build, then move ${dir}.isomer-bench-installed back to ${dir}.`
    );
  });
});
