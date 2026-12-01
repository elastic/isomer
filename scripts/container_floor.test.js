/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

const { classify, findFloor, searchOptions } = createRequire(import.meta.url)(
  './container_floor.cjs'
);

/** Passes at or above `floor`, failing below it with `kind`. */
const above =
  (floor, kind = 'oom') =>
  async (limit) =>
    limit >= floor ? 'pass' : kind;

const settings = { min: 64, max: 2048, step: 8, tries: 1 };

describe('findFloor', () => {
  it('bisects to within a step of the floor, naming what bounded it', async () => {
    const found = await findFloor({ ...settings, attempt: above(300, 'heap') });
    expect(found.result).toBe('floor');
    expect(found.passesAt).toBeGreaterThanOrEqual(300);
    expect(found.failsAt).toBeLessThan(300);
    expect(found.passesAt - found.failsAt).toBeLessThanOrEqual(8);
    expect(found.kind).toBe('heap');
  });

  it('holds a limit to every try, so a flaky pass does not lower the floor', async () => {
    const seen = new Map();
    // Below 400, the first try passes and the second fails.
    const flaky = async (limit) => {
      const count = (seen.get(limit) ?? 0) + 1;
      seen.set(limit, count);
      return limit >= 400 || count % 2 === 1 ? 'pass' : 'oom';
    };
    const found = await findFloor({ ...settings, tries: 2, attempt: flaky });
    expect(found.passesAt).toBeGreaterThanOrEqual(400);
  });

  it('says when the command fails at the maximum', async () => {
    expect(
      await findFloor({ ...settings, attempt: above(4096, 'heap') })
    ).toEqual({ result: 'fails at the maximum', failsAt: 2048, kind: 'heap' });
  });

  it('says when the command passes at the minimum', async () => {
    expect(await findFloor({ ...settings, attempt: above(0) })).toEqual({
      result: 'passes at the minimum',
      passesAt: 64,
    });
  });

  it('stops on any failure that is not about memory', async () => {
    await expect(
      findFloor({ ...settings, attempt: async () => 'exit 1:\nboom' })
    ).rejects.toThrow('2048 MB: exit 1:\nboom');
  });
});

describe('classify', () => {
  const exited = {
    status: 'exited',
    oomKilled: false,
    exitCode: 0,
    stderr: '',
  };

  it('passes a container that exited 0', () => {
    expect(classify(exited)).toBe('pass');
  });

  it('passes a command that exited 0 though the kernel killed something else', () => {
    expect(classify({ ...exited, oomKilled: true })).toBe('pass');
  });

  it('calls a kill the kernel reported an OOM, whatever stderr says', () => {
    expect(
      classify({
        ...exited,
        oomKilled: true,
        exitCode: 137,
        heapMessage: true,
      })
    ).toBe('oom');
  });

  it("calls an abort with V8's diagnostic a heap failure", () => {
    expect(
      classify({
        ...exited,
        exitCode: 134,
        heapMessage: true,
      })
    ).toBe('heap');
  });

  it('refuses a kill the kernel did not report, and a heap message without an abort', () => {
    expect(classify({ ...exited, exitCode: 137 })).toMatch(/^exit 137/);
    expect(classify({ ...exited, exitCode: 134 })).toMatch(/^exit 134/);
    expect(
      classify({
        ...exited,
        exitCode: 1,
        heapMessage: true,
      })
    ).toMatch(/^exit 1/);
  });

  it('refuses a container that has not exited', () => {
    expect(classify({ ...exited, status: 'running' })).toBe(
      'the container is running, not exited'
    );
  });
});

describe('searchOptions', () => {
  it.each([
    [['--tries', '0'], '--tries 0: a whole number of at least 1'],
    [['--step', 'x'], '--step x: a whole number of at least 1'],
    [['--min', '512', '--max', '256'], '--min 512 must be below --max 256'],
  ])('refuses %j', (options, message) => {
    expect(() => searchOptions(options)).toThrow(message);
  });
});

describe('the runner, against a stub Docker', () => {
  const RUNNER = fileURLToPath(
    new URL('./container_floor.cjs', import.meta.url)
  );
  const dir = mkdtempSync(join(tmpdir(), 'isomer-floor-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'calls.log');
  const containers = join(dir, 'containers');
  const stub = join(dir, 'docker.cjs');
  // Answers each Docker call the runner makes; MODE picks what `create` and `start` do.
  writeFileSync(
    stub,
    `const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const { STUB_LOG: log, STUB_CONTAINERS: containers, STUB_MODE: mode } = process.env;
const record = () => appendFileSync(log, args.join(' ') + '\\n');
// Each line is a container's ID and label.
const listed = () => readFileSync(containers, 'utf8').split('\\n').filter(Boolean).map((line) => line.split(' '));
const after = (flag) => args[args.indexOf(flag) + 1] ?? '';
const format = after('--format');
if (args[0] === 'rm') {
  writeFileSync(containers, listed().filter(([id]) => !args.includes(id)).map((each) => each.join(' ') + '\\n').join(''));
  // Logged only once it ends, so a runner that exits before then misses it.
  setTimeout(record, 300);
} else {
  record();
}
if (args[0] === 'info') {
  console.log(format.includes('MemoryLimit') ? 'true true' : 'linux arm64');
} else if (args[0] === 'image') {
  console.log('sha256:0123456789abcdef0123');
} else if (args[0] === 'run') {
  console.log('v24.0.0');
} else if (args[0] === 'create') {
  appendFileSync(containers, 'container-a ' + after('--label') + '\\n');
  if (mode === 'lost-create') {
    process.exit(1);
  }
  setTimeout(() => console.log('container-a'), mode === 'slow-create' ? 3000 : 0);
} else if (args[0] === 'ps') {
  // As Docker filters: \`key=value\` exactly, or a bare \`key\` with any value.
  const label = after('--filter').slice('label='.length);
  listed().filter(([, each]) => each === label || each.startsWith(label + '=')).forEach(([id]) => console.log(id));
} else if (args[0] === 'inspect' && format.includes('HostConfig')) {
  console.log('2147483648 2147483648');
} else if (args[0] === 'start') {
  if (mode === 'hang') {
    // Ignores signals, as a hung workload might; only killing the container ends it.
    setInterval(() => {
      if (readFileSync(log, 'utf8').includes('kill container-a')) {
        process.exit(137);
      }
    }, 50);
  } else if (mode === 'heap') {
    // V8's diagnostic, split across writes, then more stderr than the runner keeps.
    process.stderr.write('FATAL ERROR: Reached heap limit Allocation failed - JavaScr');
    setTimeout(() => {
      process.stderr.write('ipt heap out of memory\\n' + 'x'.repeat(100 * 1024));
      process.exitCode = 134;
    }, 50);
  } else {
    process.exit(1);
  }
} else if (args[0] === 'inspect') {
  console.log({ 'lost-running': 'running false 0', heap: 'exited false 134' }[mode] ?? 'exited false 0');
}
`
  );
  const env = (mode) => ({
    ...process.env,
    ISOMER_FLOOR_DOCKER: stub,
    STUB_LOG: log,
    STUB_CONTAINERS: containers,
    STUB_MODE: mode,
  });
  const command = [RUNNER, '--no-build', '--profile', 'default', '--', 'node'];
  const reset = () => {
    writeFileSync(log, '');
    writeFileSync(containers, 'other-run isomer-floor=another-run\n');
  };
  const removals = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('rm '));
  const run = (mode) =>
    spawnSync(process.execPath, command, { env: env(mode), encoding: 'utf8' });

  it.each([
    ['lost-running', 'the container is running, not exited'],
    ['lost-exited', 'docker start exited 1 for a container that exited 0'],
  ])('never counts a run the client lost as a pass (%s)', (mode, message) => {
    reset();
    const { status, stderr } = run(mode);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(removals()).toEqual(['rm -f container-a']);
  });

  it('removes a container `docker create` made but never named, and no other run’s', () => {
    reset();
    const { status, stderr } = run('lost-create');
    expect(status).toBe(1);
    expect(stderr).toContain('docker create failed');
    expect(removals()).toEqual(['rm -f container-a']);
  });

  it("finds V8's diagnostic split across chunks and past the stderr it keeps", () => {
    reset();
    const { status, stdout } = run('heap');
    expect(status).toBe(0);
    expect(stdout).toContain(
      "| `default` | fails at 2048 MB, the maximum tried | V8's heap limit |"
    );
  });

  // Windows delivers no SIGINT a script can handle.
  it.skipIf(process.platform === 'win32').each([
    ['an attached run that ignores signals', 'hang', 'start --attach'],
    ['a create still in flight', 'slow-create', 'create '],
  ])(
    'removes only its own container when interrupted during %s',
    async (_, mode, during) => {
      reset();
      const child = spawn(process.execPath, command, { env: env(mode) });
      for (let wait = 0; wait < 100; wait += 1) {
        if (readFileSync(log, 'utf8').includes(during)) {
          break;
        }
        await new Promise((done) => setTimeout(done, 100));
      }
      child.kill('SIGINT');
      const code = await new Promise((done) => child.on('close', done));
      expect(code).toBe(130);
      expect(removals()).toEqual(['rm -f container-a']);
      if (mode === 'slow-create') {
        expect(readFileSync(log, 'utf8')).not.toContain('start --attach');
      }
    },
    30_000
  );
});
