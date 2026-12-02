/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

/** Each test spawns the CLI, and some run real children, which take longer under a full test run. */
const SPAWNS = 60_000;

const RUN = fileURLToPath(new URL('../cli/run.cjs', import.meta.url));
const bench = (...args: string[]) =>
  spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });

describe('bench compare', { timeout: SPAWNS }, () => {
  it('needs suites to run', () => {
    const { status, stderr } = bench('compare', '--swap', 'a=b');
    expect(status).toBe(1);
    expect(stderr).toContain('compare: name the suites to run');
  });

  it('needs one --swap', () => {
    const { status, stderr } = bench('compare', 'load');
    expect(status).toBe(1);
    expect(stderr).toContain('give one --swap');
  });

  it('refuses a --swap that is not <package>=<path>', () => {
    const { status, stderr } = bench('compare', 'load', '--swap', 'react');
    expect(status).toBe(1);
    expect(stderr).toContain('<package>=<value>');
  });

  it('refuses --check, since it gates nothing', () => {
    const { status, stderr } = bench(
      'compare',
      'charts',
      '--check',
      '--swap',
      'a=b'
    );
    expect(status).toBe(1);
    expect(stderr).toContain('compare takes no --check');
  });

  it('refuses a build of another package', () => {
    const dir = mkdtempSync(join(tmpdir(), 'isomer-bench-swap-'));
    try {
      writeFileSync(join(dir, 'package.json'), '{"name":"not-react"}');
      const { status, stderr } = bench(
        'compare',
        'load',
        '--swap',
        `react=${dir}`
      );
      expect(status).toBe(1);
      expect(stderr).toContain('that build is not-react');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('bench revision across config loading', { timeout: SPAWNS }, () => {
  const root = mkdtempSync(join(tmpdir(), 'isomer-bench-revision-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each(['load', 'compare'])(
    'retains the starting commit across config loading for %s',
    (command) => {
      const repo = mkdtempSync(join(root, 'repo-'));
      const env = { ...process.env };
      const localGitVariables = execFileSync(
        'git',
        ['rev-parse', '--local-env-vars'],
        {
          encoding: 'utf8',
        }
      )
        .trim()
        .split('\n');
      for (const name of localGitVariables) {
        delete env[name];
      }
      const source = dirname(dirname(RUN));
      const target = join(repo, 'packages/isomer-benchmarks');
      mkdirSync(target, { recursive: true });
      cpSync(join(source, 'cli'), join(target, 'cli'), { recursive: true });
      symlinkSync(join(source, 'lib'), join(target, 'lib'), 'junction');
      symlinkSync(
        join(source, 'node_modules'),
        join(target, 'node_modules'),
        'junction'
      );
      symlinkSync(
        join(source, 'node_modules'),
        join(repo, 'node_modules'),
        'junction'
      );
      const git = (...args: string[]) =>
        execFileSync(
          'git',
          [
            '-c',
            'user.name=t',
            '-c',
            'user.email=t@t',
            '-c',
            'commit.gpgsign=false',
            '-c',
            'core.hooksPath=/dev/null',
            ...args,
          ],
          { cwd: repo, encoding: 'utf8', env }
        ).trim();
      const config = join(repo, 'pack.cjs');
      const installed = join(repo, 'consumer/node_modules/fixture-revision');
      const candidate = join(repo, 'candidate');
      for (const { dir, version } of [
        { dir: installed, version: '1.0.0' },
        { dir: candidate, version: '2.0.0' },
      ]) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({
            name: 'fixture-revision',
            version,
            main: 'index.cjs',
          })
        );
        writeFileSync(
          join(dir, 'index.cjs'),
          `module.exports = ${JSON.stringify(version)};`
        );
      }
      writeFileSync(
        join(repo, 'consumer/entry.cjs'),
        "module.exports = require('fixture-revision');"
      );
      const body =
        "module.exports = { name: 'revision', entries: ['./consumer/entry.cjs'] };";
      writeFileSync(
        config,
        `require('node:child_process').execFileSync('git', ['checkout', '-q', 'next'], { cwd: __dirname });\n${body}`
      );
      git('init', '-q');
      git('add', 'pack.cjs');
      git('commit', '-q', '-m', 'starting config');
      const starting = git('rev-parse', 'HEAD');
      writeFileSync(config, body);
      git('add', 'pack.cjs');
      git('commit', '-q', '-m', 'next config');
      git('branch', 'next');
      git('checkout', '-q', starting);
      expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');

      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [
          join(target, 'cli/run.cjs'),
          ...(command === 'compare'
            ? ['compare', 'load', '--swap', `fixture-revision=${candidate}`]
            : ['load']),
          '--runs',
          '1',
          '--json',
          '--config',
          config,
          '--scenarios',
          command === 'compare' ? './consumer/entry.cjs' : 'node',
        ],
        { cwd: repo, encoding: 'utf8', env }
      );
      expect(stderr).toBe('');
      expect(status).toBe(0);
      const { environment } = JSON.parse(stdout) as {
        environment: { commit: string; uncommitted: boolean };
      };
      expect(environment).toMatchObject({
        commit: starting,
        uncommitted: true,
      });
      expect(git('rev-parse', 'HEAD')).not.toBe(starting);
      expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
    }
  );
});

describe('bench --check', { timeout: SPAWNS }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'isomer-bench-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const config = (name: string, body: object) => {
    const file = join(dir, `${name}.cjs`);
    writeFileSync(file, `module.exports = ${JSON.stringify(body)};`);
    return file;
  };

  it('refuses --scenarios, since it runs what is bounded', () => {
    const { status, stderr } = bench('charts', '--check', '--scenarios', 'a');
    expect(status).not.toBe(0);
    expect(stderr).toContain('it takes no --scenarios');
  });

  it('refuses to write a baseline, since a baseline needs every row', () => {
    const file = fileURLToPath(
      new URL('../baselines/check-only.json', import.meta.url)
    );
    const { status, stderr } = bench('charts', '--check', '--write', file);
    expect(status).toBe(1);
    expect(stderr).toContain('it writes no baseline');
    expect(existsSync(file)).toBe(false);
  });

  it('writes a checked run anywhere else', () => {
    const body = config('node-only', {
      name: 'n',
      entries: ['@elastic/isomer-primitives-charts/scene'],
      bounds: { load: { node: { modules: 0 } } },
    });
    const file = join(dir, 'checked.json');
    const { status } = bench(
      'load',
      '--check',
      '--runs',
      '1',
      '--config',
      body,
      '--write',
      file
    );
    expect(status).toBe(0);
    expect(existsSync(file)).toBe(true);
  });

  it('refuses a bound on a scenario named `__proto__`, beside a valid one', () => {
    const file = join(dir, 'proto.cjs');
    // As JSON, so `__proto__` is the bounds' own key, as a config could hold it.
    const bounds = '{"load":{"node":{"modules":0},"__proto__":{"modules":0}}}';
    writeFileSync(
      file,
      `module.exports = { name: 'p', entries: ['@elastic/isomer-primitives-charts/scene'], bounds: JSON.parse(${JSON.stringify(bounds)}) };`
    );
    const { status, stderr } = bench(
      'load',
      '--check',
      '--runs',
      '1',
      '--config',
      file
    );
    expect(status).not.toBe(0);
    expect(stderr).toContain('unknown scenario __proto__');
  });

  it('refuses a suite nothing bounds', () => {
    const file = config('unbounded', { name: 'a', entries: ['a'], charts: {} });
    const { status, stderr } = bench('charts', '--check', '--config', file);
    expect(status).not.toBe(0);
    expect(stderr).toContain('charts: nothing to check');
  });

  it('refuses a bound on a scenario the suite has no row for', () => {
    const file = config('misnamed', {
      name: 'a',
      entries: ['a'],
      charts: {},
      bounds: { charts: { 'a:nope': { peakRssMb: 1 } } },
    });
    const { status, stderr } = bench('charts', '--check', '--config', file);
    expect(status).not.toBe(0);
    expect(stderr).toContain('charts: unknown scenario a:nope');
  });

  it('refuses bounds under a name that is not a suite, beside valid ones', () => {
    const file = config('misspelled', {
      name: 'a',
      entries: ['a'],
      charts: {},
      bounds: {
        charts: { 'a:resolve': { peakRssMb: 1 } },
        chart: { 'a:resolve': { peakRssMb: 1 } },
      },
    });
    const { status, stderr } = bench('charts', '--check', '--config', file);
    expect(status).not.toBe(0);
    expect(stderr).toContain('`bounds` names chart, not a suite');
  });

  it('refuses a measure two configs both bound', () => {
    const body = (peakRssMb: number) => ({
      name: 't',
      entries: ['a'],
      charts: {},
      bounds: { charts: { 't:resolve': { peakRssMb } } },
    });
    const { status, stderr } = bench(
      'charts',
      '--check',
      '--config',
      config('first', body(1)),
      '--config',
      config('second', body(2))
    );
    expect(status).not.toBe(0);
    expect(stderr).toContain('t:resolve peakRssMb: bounded twice');
  });
});

describe('bench --check on a measured scenario', { timeout: SPAWNS }, () => {
  // Inside this package, so the charts pack and the runtime resolve from the config.
  mkdirSync(
    join(dirname(fileURLToPath(import.meta.url)), '../node_modules/.cache'),
    { recursive: true }
  );
  const dir = mkdtempSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      '../node_modules/.cache/check-'
    )
  );
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const check = (peakRssMb: number) => {
    const file = join(dir, `bound-${peakRssMb}.cjs`);
    writeFileSync(
      file,
      `module.exports = ${JSON.stringify({
        name: 't',
        entries: ['@elastic/isomer-primitives-charts'],
        charts: {},
        bounds: { charts: { 't:resolve': { peakRssMb } } },
      })};`
    );
    return bench('charts', '--check', '--runs', '1', '--config', file);
  };

  it('passes a median under its bound and fails one over it', () => {
    const under = check(100_000);
    expect(under.status).toBe(0);
    expect(under.stdout).toContain('✓ t:resolve peakRssMb');
    const over = check(1);
    expect(over.status).toBe(1);
    expect(over.stdout).toContain('✗ t:resolve peakRssMb');
    expect(over.stderr).toContain('1 of 1 over their bound.');
  });
});

describe('bench --check with a bound of 0', { timeout: SPAWNS }, () => {
  const cache = join(
    dirname(fileURLToPath(import.meta.url)),
    '../node_modules/.cache'
  );
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'zero-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('passes a measured 0 at its bound', () => {
    const file = join(dir, 'zero.cjs');
    writeFileSync(
      file,
      `module.exports = ${JSON.stringify({
        name: 'zero',
        entries: ['@elastic/isomer-primitives-charts/scene'],
        bounds: { load: { node: { modules: 0 } } },
      })};`
    );
    const { status, stdout } = bench(
      'load',
      '--check',
      '--runs',
      '1',
      '--config',
      file
    );
    expect(status).toBe(0);
    expect(stdout).toContain('✓ node modules: 0.0, bound 0');
  });
});

describe('bench size --check', { timeout: SPAWNS }, () => {
  const cache = join(
    dirname(fileURLToPath(import.meta.url)),
    '../node_modules/.cache'
  );
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'size-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const entry = '@elastic/isomer-primitives-charts/scene';
  const check = (name: string, measures: object) => {
    const file = join(dir, `${name}.cjs`);
    writeFileSync(
      file,
      `module.exports = ${JSON.stringify({
        name,
        entries: [entry],
        bounds: { size: { [entry]: measures } },
      })};`
    );
    return bench('size', '--check', '--config', file);
  };

  it('refuses an entry with a size it has no bound for', () => {
    const { status, stderr } = check('gap', { nodeKb: 100_000 });
    expect(status).toBe(1);
    expect(stderr).toContain(`size: no bound for ${entry} browserKb`);
  });

  it('passes an entry under both bounds and fails one over', () => {
    expect(check('under', { nodeKb: 100_000, browserKb: 100_000 }).status).toBe(
      0
    );
    const over = check('over', { nodeKb: 100_000, browserKb: 0 });
    expect(over.status).toBe(1);
    expect(over.stdout).toContain(`✗ ${entry} browserKb`);
  });
});

describe('bench charts with an engine', { timeout: SPAWNS }, () => {
  const cache = join(
    dirname(fileURLToPath(import.meta.url)),
    '../node_modules/.cache'
  );
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'engine-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const draw = (name: string, adapter: string, row = 'one') => {
    writeFileSync(join(dir, `${name}.engine.cjs`), adapter);
    const file = join(dir, `${name}.cjs`);
    writeFileSync(
      file,
      `module.exports = ${JSON.stringify({
        name,
        entries: ['@elastic/isomer-primitives-charts'],
        charts: { engine: `./${name}.engine.cjs` },
      })};`
    );
    return bench(
      'charts',
      '--runs',
      '1',
      '--json',
      '--config',
      file,
      '--scenarios',
      `${name}:${row}`
    );
  };

  it('fails a row the engine draws nothing for', () => {
    const { status, stderr } = draw(
      'blank',
      `module.exports = { createRenderers: () => [{
        id: 'blank', environments: ['node'], supports: () => true, render: () => null,
      }] };`
    );
    expect(status).not.toBe(0);
    expect(stderr).toContain(
      "the engine drew nothing for 1 of this composition's charts, such as chart"
    );
  });

  it('draws with a frozen engine whose methods read private fields, and reports its PNG in pixels', () => {
    const { status, stdout, stderr } = draw(
      'private',
      `class Engine {
        #kinds = new Set(['xy']);
        id = 'private';
        environments = ['node'];
        supports(kind) { return this.#kinds.has(kind); }
        render() { return this.#kinds.size > 0 ? 'drawn' : null; }
      }
      module.exports = { createRenderers: () => [Object.freeze(new Engine())] };`
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    const {
      runs: [{ pngWidthPx, pngHeightPx }],
      environment,
    } = JSON.parse(stdout) as {
      runs: [{ pngWidthPx: number; pngHeightPx: number }];
      environment: { packages: Record<string, string | null> };
    };
    expect(environment.packages).not.toHaveProperty('@takumi-rs/core');
    expect(environment.packages).not.toHaveProperty('takumi-pdf');
    // The charts frame's default width, 960, at 2×; the height fits the content.
    expect(pngWidthPx).toBe(1920);
    expect(pngHeightPx).toBeGreaterThan(0);
    expect(pngHeightPx).toBeLessThan(pngWidthPx);
    expect(pngHeightPx % 2).toBe(0);
  });

  it('keeps every config, child and the result in production, whatever a config sets', () => {
    const production = (who: string) =>
      `if (process.env.NODE_ENV !== 'production') throw new Error('${who} under NODE_ENV ' + process.env.NODE_ENV);`;
    // Runs in each child before `run.cjs` does, so it sees the environment the child inherited.
    const preload = join(dir, 'env.preload.cjs');
    writeFileSync(
      preload,
      `if (process.argv.includes('--child')) { ${production('child started')} }`
    );
    writeFileSync(
      join(dir, 'env.engine.cjs'),
      `module.exports = { createRenderers: () => [{
        id: 'env', environments: ['node'], supports: () => true, render: () => 'drawn',
      }] };`
    );
    const config = (name: string, body: object, after = '') => {
      const file = join(dir, `${name}.cjs`);
      writeFileSync(
        file,
        `${production(`${name} loaded`)} ${after}
        module.exports = ${JSON.stringify({
          name,
          entries: ['@elastic/isomer-primitives-charts'],
          ...body,
        })};`
      );
      return file;
    };
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        RUN,
        'charts',
        '--runs',
        '1',
        '--json',
        '--config',
        config(
          'env',
          { charts: { engine: './env.engine.cjs' } },
          "process.env.NODE_ENV = 'development';"
        ),
        '--config',
        config(
          'env-next',
          { charts: {} },
          "process.env.NODE_ENV = 'development';"
        ),
        '--scenarios',
        'env:one',
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_OPTIONS: `--require ${JSON.stringify(preload)}`,
        },
      }
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    const { environment } = JSON.parse(stdout) as {
      environment: { env: { NODE_ENV: string | null } };
    };
    expect(environment.env.NODE_ENV).toBe('production');
  });

  it('fails a grid the engine draws only some panels of', () => {
    const { status, stderr } = draw(
      'partial',
      `module.exports = { createRenderers: () => [{
        id: 'partial', environments: ['node'], supports: () => true,
        render: (scene, { nodeId }) => (Number(nodeId.slice('panel-'.length)) % 2 === 0 ? 'drawn' : null),
      }] };`,
      'budget-grid'
    );
    expect(status).not.toBe(0);
    expect(stderr).toContain(
      "the engine drew nothing for 20 of this composition's charts, such as panel-1"
    );
  });
});

describe('bench takumi', { timeout: SPAWNS }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'isomer-takumi-test-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(['png-first', 'pdf-page'])(
    'rejects invalid but renderable input for %s',
    (scenario) => {
      const suite = join(dirname(RUN), 'suites/takumi.cjs');
      const runtime = join(dirname(RUN), '../../isomer-runtime');
      const { status, stderr } = spawnSync(
        process.execPath,
        [
          '-e',
          `
      const { createRequire } = require('node:module');
      const fromRuntime = createRequire(${JSON.stringify(runtime)} + '/noop.cjs');
      const runtimeEntry = fromRuntime.resolve('@elastic/isomer-runtime');
      const api = fromRuntime(runtimeEntry);
      const create = api.createIsomerRuntime;
      const createIsomerRuntime = (...args) => {
        const runtime = create(...args);
        for (const method of ['render', 'renderPages']) {
          const original = runtime.surfaces.snapshot[method];
          runtime.surfaces.snapshot[method] = (input, options) => {
            const invalid = structuredClone(input);
            (Array.isArray(invalid) ? invalid[0] : invalid).body[0].body[0].title = '';
            original(invalid, { onValidationError: 'collect' });
            return original(invalid, options);
          };
        }
        return runtime;
      };
      require.cache[runtimeEntry].exports = { ...api, createIsomerRuntime };
      const suite = require(${JSON.stringify(suite)});
      suite.scenarios().then(rows => suite.prepare(rows.filter(({name}) => name === ${JSON.stringify(scenario)})))
        .then(() => { throw new Error('accepted invalid input'); }, error => {
          if (error.name !== 'CompositionValidationError') throw error;
        }).catch(error => { console.error(error); process.exitCode = 1; });
    `,
        ],
        { encoding: 'utf8' }
      );
      expect(stderr).toBe('');
      expect(status).toBe(0);
    }
  );

  it('passes cacheMaxBytes: 0 only for the no-cache comparison', () => {
    const preload = join(dir, 'cache.cjs');
    writeFileSync(
      preload,
      `
      if (process.argv.includes('--child')) {
        const { createRequire } = require('node:module');
        const fromBench = createRequire(${JSON.stringify(RUN)});
        const api = fromBench('@elastic/isomer-image-takumi');
        const create = api.createTakumiImageBackend;
        api.createTakumiImageBackend = options => {
          const expected = process.argv.includes('png-repeat-nocache') ? 0 : undefined;
          if (options.cacheMaxBytes !== expected) throw new Error('wrong cache setting');
          return create(options);
        };
      }
    `
    );
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        RUN,
        'takumi',
        '--runs',
        '1',
        '--json',
        '--scenarios',
        'png-repeat,png-repeat-nocache',
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_OPTIONS: `--require ${JSON.stringify(preload)}`,
        },
      }
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    const { runs, environment } = JSON.parse(stdout) as {
      runs: Array<{ outputs: number }>;
      environment: { packages: Record<string, string | null> };
    };
    expect(runs.map(({ outputs }: { outputs: number }) => outputs)).toEqual([
      660, 660,
    ]);
    expect(environment.packages['@takumi-rs/core']).toEqual(expect.any(String));
  }, 120_000);

  it('draws every slide, repeats the repeated rows and reports their growth', () => {
    const { status, stdout, stderr } = bench(
      'takumi',
      '--runs',
      '1',
      '--json',
      '--scenarios',
      'backend,png-deck,pdf-repeat,pdf-page'
    );
    expect(stderr).toBe('');
    expect(status).toBe(0);
    const { runs } = JSON.parse(stdout) as {
      runs: Array<{
        scenario: string;
        peakRssMb: number;
        rssAfterMb: number;
        [key: string]: unknown;
      }>;
    };
    for (const { peakRssMb, rssAfterMb } of runs) {
      expect(peakRssMb).toBeGreaterThanOrEqual(rssAfterMb);
    }
    const row = (name: string) =>
      runs.find(({ scenario }) => scenario === name);
    expect(row('backend')).toMatchObject({ outputs: 0 });
    expect(row('backend')).not.toHaveProperty('inputKb');
    expect(row('png-deck')).toMatchObject({ outputs: 33 });
    expect(row('png-deck')).not.toHaveProperty('growthMb');
    expect(row('pdf-repeat')).toMatchObject({ outputs: 20, pages: 33 });
    expect(row('pdf-repeat')).toHaveProperty('growthMb');
    expect(row('pdf-page')).toMatchObject({ outputs: 1, pages: 1 });
  }, 120_000);
});
