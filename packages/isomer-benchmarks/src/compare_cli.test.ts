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
  renameSync,
  rmSync,
  symlinkSync,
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
      child.once('exit', early);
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
    child.off('exit', early!);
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
      {
        env: { ...process.env, FIXTURE_LOG: log },
        stdio: ['ignore', 'ignore', 'pipe'],
      }
    );
    const exited = new Promise<number | null>((resolve) =>
      child.on('exit', (code) => resolve(code))
    );
    try {
      await ready(child, log, '2.0.0');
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

  it('cleans a staging copy interrupted by SIGTERM', () => {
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
    const { status, stderr } = bench(
      { NODE_OPTIONS: `--require=${preload}` },
      'compare',
      'load',
      '--runs',
      '1',
      '--scenarios',
      'fixture-pkg',
      '--config',
      config,
      '--swap',
      `fixture-pkg=${build('b-stage-interrupt')}`
    );
    expect(status).toBe(143);
    expect(stderr).toContain('stopped by SIGTERM');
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
  supports: () => ${behavior === 'skip' ? 'false' : 'true'},
  render: () => { ${behavior === 'throw' ? "throw 'draw failed';" : `return React.createElement('div', {style: {width: 20, height: 20, background: '${behavior}'}}, '${behavior}');`} }
}];`,
    });
  };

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
        `const real = require(${JSON.stringify(realCharts)});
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
  ] as const)(
    'checks real snapshot and PNG output with a %s engine',
    (behavior, status, reason) => {
      const { dir, pkg, config } = installed(['fixture-pkg'], {
        charts: { engine: './engine.cjs' },
      });
      engine(pkg, '1.0.0', behavior === 'throw' ? 'throw' : 'red');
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
          engineExamples: 2,
          fallbackExamples: 2,
          problems: [],
        });
        expect(run.stdout).toContain('2 engine-drawn examples');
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
