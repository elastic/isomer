/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

/** Each test spawns the CLI, and most draw every charts-pack example, which takes longer under a full test run. */
const SPAWNS = 120_000;

const RUN = fileURLToPath(new URL('../cli/run.cjs', import.meta.url));
const bench = (...args: string[]) =>
  spawnSync(process.execPath, [RUN, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });

describe('bench compare', { timeout: SPAWNS }, () => {
  const root = mkdtempSync(join(tmpdir(), 'isomer-bench-compare-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  // What this checkout draws, for a stand-in to answer `parity` with.
  let drawn: string | undefined;

  /**
   * A stand-in for another checkout: its `bench <suite>` answers one
   * `nodes-10` run of `assembleMs`, the next of `times` each call, and one
   * scenario this checkout lacks; its `bench parity` answers what this
   * checkout draws, with `redrawn` changing the first example's markup and
   * `engineless` saying the pack drew them all.
   */
  const checkout = (
    name: string,
    { times = [1], redrawn = false, engineless = false, fails = false } = {}
  ) => {
    drawn ??= bench('parity').stdout;
    const dir = join(root, name);
    const cli = join(dir, 'packages/isomer-benchmarks/cli');
    mkdirSync(cli, { recursive: true });
    mkdirSync(join(dir, 'packages/isomer-benchmarks/lib/cjs'), {
      recursive: true,
    });
    writeFileSync(join(dir, 'packages/isomer-benchmarks/lib/cjs/index.js'), '');
    writeFileSync(join(cli, 'drawn.json'), drawn);
    writeFileSync(
      join(cli, 'run.cjs'),
      `const { appendFileSync, existsSync, readFileSync } = require('node:fs');
      const { join } = require('node:path');
      const log = join(__dirname, 'calls.log');
      const [command] = process.argv.slice(2);
      if (command === 'parity') {
        const { drawn } = JSON.parse(readFileSync(join(__dirname, 'drawn.json'), 'utf8'));
        if (${redrawn}) {
          Object.values(drawn)[0].markup = 'redrawn';
        }
        if (${engineless}) {
          Object.values(drawn).forEach((each) => { each.engine = false; });
        }
        process.stdout.write(JSON.stringify({ drawn }));
      } else {
        if (${fails}) {
          process.stderr.write('the stand-in failed');
          process.exit(1);
        }
        const call = existsSync(log) ? readFileSync(log, 'utf8').split('\\n').length - 1 : 0;
        appendFileSync(log, process.argv.slice(2).join(' ') + '\\n');
        process.stdout.write(JSON.stringify({
          environment: { commit: (call === 0 ? 'a' : 'b').repeat(40), uncommitted: false },
          scenarios: [{ name: 'nodes-10', about: '' }, { name: 'elsewhere', about: '' }],
          runs: [{ scenario: 'nodes-10', assembleMs: ${JSON.stringify(times)}[call] }],
        }));
      }`
    );
    return dir;
  };
  const calls = (dir: string) =>
    readFileSync(
      join(dir, 'packages/isomer-benchmarks/cli/calls.log'),
      'utf8'
    ).trim();

  it('alternates which checkout goes first, and takes each median over every round', () => {
    const other = checkout('rounds', { times: [40, 20, 10] });
    const { status, stdout, stderr } = bench(
      'compare',
      'synthetic',
      '--against',
      other,
      '--runs',
      '3',
      '--scenarios',
      'nodes-10'
    );
    expect(stderr.trim().split('\n')).toEqual([
      'round 1 of 3: synthetic, Against',
      'round 1 of 3: synthetic, Here',
      'round 2 of 3: synthetic, Here',
      'round 2 of 3: synthetic, Against',
      'round 3 of 3: synthetic, Against',
      'round 3 of 3: synthetic, Here',
    ]);
    expect(status).toBe(0);
    expect(calls(other).split('\n')).toEqual(
      Array.from(
        { length: 3 },
        () => 'synthetic --runs 1 --json --scenarios nodes-10'
      )
    );
    // The median of the stand-in's 40, 20 and 10, which is not its first, its last or its mean.
    expect(stdout).toMatch(/\| `nodes-10` \| Assemble \(ms\) \| 20\.0 \| /);
    expect(stdout).toContain('Median of 3 runs per scenario and side.');
    // Its commit changed between rounds, so its first commit can't reproduce the run.
    expect(stdout).toContain(
      'Against: commit `aaaaaaaa` with uncommitted changes.'
    );
    expect(stdout).toContain(
      'Only Against has `elsewhere`, so nothing compares it.'
    );
    expect(stdout).toMatch(
      /All [1-9]\d* examples drew the same markup and PNG on both sides, [1-9]\d* of them through an engine\./
    );
  });

  it('gives the change from the other checkout to this one', () => {
    const { status, stdout } = bench(
      'compare',
      'synthetic',
      '--against',
      checkout('change', { times: [1000] }),
      '--runs',
      '1',
      '--scenarios',
      'nodes-10',
      '--json'
    );
    expect(status).toBe(0);
    const {
      suites: [{ comparison, runs }],
    } = JSON.parse(stdout) as {
      suites: [
        {
          comparison: Record<string, Record<string, Record<string, number>>>;
          runs: { against: unknown[]; here: unknown[] };
        },
      ];
    };
    const { a, b, delta } = comparison['nodes-10']!.assembleMs!;
    expect(a).toBe(1000);
    // This checkout assembles its runtime in a few milliseconds.
    expect(b).toBeLessThan(1000);
    expect(delta).toBe(b! - 1000);
    expect(runs.against).toHaveLength(1);
    expect(runs.here).toHaveLength(1);
  });

  it('runs a suite whose sizes repeat exactly once per checkout, whatever --runs says', () => {
    const other = checkout('once');
    const { status, stdout, stderr } = bench(
      'compare',
      'size',
      '--against',
      other,
      '--runs',
      '3',
      '--scenarios',
      '@elastic/isomer-sdk/text'
    );
    expect(status).toBe(0);
    expect(calls(other).split('\n')).toHaveLength(1);
    expect(stderr.trim().split('\n')).toEqual([
      'round 1 of 1: size, Against',
      'round 1 of 1: size, Here',
    ]);
    expect(stdout).toContain('Median of 1 run per scenario and side.');
  });

  it('exits 1 and names an example the other checkout draws differently', () => {
    const { status, stdout, stderr } = bench(
      'compare',
      'synthetic',
      '--against',
      checkout('redrawn', { redrawn: true }),
      '--runs',
      '1',
      '--scenarios',
      'nodes-10'
    );
    expect(status).toBe(1);
    expect(stdout).toMatch(
      /1 problem over [1-9]\d* examples:\n\n- \S+ \S+: markup differ\n/
    );
    // The tables still print, since the numbers are what the difference bought.
    expect(stdout).toContain('| `nodes-10` | Assemble (ms) |');
    expect(stderr).toContain("The two sides don't draw the same");
  });

  it('exits 1 when no example was drawn by an engine on both sides', () => {
    const { status, stdout } = bench(
      'compare',
      'synthetic',
      '--against',
      checkout('engineless', { engineless: true }),
      '--runs',
      '1',
      '--scenarios',
      'nodes-10'
    );
    expect(status).toBe(1);
    expect(stdout).toContain(
      '- no example was drawn by an engine on both sides'
    );
  });

  it('names the checkout whose run failed, with what it printed', () => {
    const other = checkout('fails', { fails: true });
    const { status, stderr } = bench(
      'compare',
      'synthetic',
      '--against',
      other,
      '--scenarios',
      'nodes-10'
    );
    expect(status).toBe(1);
    expect(stderr).toContain(`failed in ${other}:\nthe stand-in failed`);
  });

  it.each([
    [['--against', 'x'], 'compare: name the suites to run'],
    [['load'], 'compare: give --against <checkout>'],
    [
      ['nothing', '--against', join(RUN, '../../../..')],
      'nothing: unknown suite',
    ],
    [['load', '--against', 'x', '--check'], 'compare takes no --check'],
    [['load', '--against', 'x', '--swap', 'y'], 'compare takes no --swap'],
    [
      ['load', '--against', 'x', '--config', 'y', '--against-config', 'z'],
      'or --config <file> with --against-config <file>',
    ],
    [['load', '--config', 'y'], 'compare: give --against <checkout>'],
    [['load', '--against-config', 'y'], 'compare: give --against <checkout>'],
    [
      ['load,synthetic', '--config', 'y', '--against-config', 'z'],
      'synthetic measures its own pack; it takes no --config',
    ],
    [
      ['load', '--against', dirname(RUN)],
      'no built checkout of this repository is there',
    ],
  ])('refuses %j', (args, message) => {
    const { status, stderr } = bench('compare', ...args);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
  });
});

describe('bench compare with two pack configs', { timeout: SPAWNS }, () => {
  // Under this package, so the SDK and the runtime resolve beside each pack.
  const cache = join(dirname(RUN), '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const root = mkdtempSync(join(cache, 'compare-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('measures each side with its own config, and draws parity from them', () => {
    for (const [side, entry] of [
      ['other', 'module.exports = 1;'],
      [
        'mine',
        "module.exports = [require('./one.cjs'), require('./two.cjs')];",
      ],
    ] as const) {
      mkdirSync(join(root, side));
      writeFileSync(
        join(root, side, 'isomer-bench.config.cjs'),
        "module.exports = { name: 'fix', entries: ['./entry.cjs'] };"
      );
      writeFileSync(join(root, side, 'entry.cjs'), entry);
      writeFileSync(join(root, side, 'one.cjs'), 'module.exports = 1;');
      writeFileSync(join(root, side, 'two.cjs'), 'module.exports = 2;');
    }
    // Relative paths, from somewhere that is neither pack's directory.
    const { status, stdout } = spawnSync(
      process.execPath,
      [
        RUN,
        'compare',
        'load',
        '--config',
        'mine/isomer-bench.config.cjs',
        '--against-config',
        'other/isomer-bench.config.cjs',
        '--runs',
        '1',
        '--scenarios',
        './entry.cjs',
      ],
      { cwd: root, encoding: 'utf8' }
    );
    expect(status).toBe(0);
    expect(stdout).toContain(
      '# `mine/isomer-bench.config.cjs` against `other/isomer-bench.config.cjs`'
    );
    expect(stdout).toMatch(
      /Against: `fix` with @elastic\/isomer-sdk \S+, @elastic\/isomer-runtime \S+/
    );
    // The other side's entry is one module; this side's requires two more.
    expect(stdout).toContain('| `./entry.cjs` | CJS modules | 1 | 3 | +2 |');
    // Neither config names an engine; this repository's own engine config would draw.
    expect(stdout).toContain(
      "Neither side's configs name a chart engine, so nothing was drawn."
    );
  });
});

describe('bench parity', { timeout: SPAWNS }, () => {
  // Under this package, so the charts pack, the runtime and takumi resolve from it.
  const cache = join(dirname(RUN), '../node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'parity-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('says which examples the engine drew, and fails one it drew nothing for', () => {
    const engine = join(dir, 'engine.cjs');
    writeFileSync(
      engine,
      `module.exports = { createRenderers: () => [{
        id: 'some', environments: ['node'],
        supports: (kind) => kind === 'metric' || kind === 'gauge',
        render: (scene) => (scene.kind === 'metric' ? 'drawn' : null),
      }] };`
    );
    const config = join(dir, 'isomer-bench.config.cjs');
    writeFileSync(
      config,
      `module.exports = ${JSON.stringify({
        name: 'some',
        entries: ['@elastic/isomer-primitives-charts'],
        charts: { engine: './engine.cjs' },
      })};`
    );
    const { status, stdout, stderr } = bench('parity', '--config', config);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    const { drawn } = JSON.parse(stdout) as {
      drawn: Record<string, Record<string, unknown>>;
    };
    expect(drawn['some:metric#0 light']).toEqual({
      markup: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      png: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      engine: true,
    });
    // Light and dark draw differently, so a hash of something constant would show here.
    expect(drawn['some:metric#0 dark']?.markup).not.toBe(
      drawn['some:metric#0 light']?.markup
    );
    expect(drawn['some:metric#0 dark']?.png).not.toBe(
      drawn['some:metric#0 light']?.png
    );
    expect(drawn['some:gauge#0 light']).toEqual({
      failed: 'the engine drew nothing for a chart it supports',
    });
    // The pack draws what the engine doesn't support.
    expect(drawn['some:xyChart#0 light']).toMatchObject({ engine: false });
  });

  it('takes --config alone', () => {
    const { status, stderr } = bench('parity', '--runs', '3');
    expect(status).toBe(1);
    expect(stderr).toContain('parity takes --config alone, not --runs');
  });
});
