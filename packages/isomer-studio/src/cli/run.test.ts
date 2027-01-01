/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment node

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openBrowser, runCli } from './run';

describe('openBrowser', () => {
  it('reports an opener that does not exist instead of throwing', async () => {
    const error = await new Promise<Error>((resolve) =>
      openBrowser(
        'http://127.0.0.1:5179/',
        resolve,
        'isomer-studio-missing-opener'
      )
    );

    expect(error).toMatchObject({ code: 'ENOENT' });
  });
});

describe('runCli', () => {
  it('registers project resolution before init imports the pack entry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'isomer-studio-init-'));
    try {
      writeFileSync(join(dir, 'package.json'), '{"name":"pack"}');
      const calls: string[] = [];
      const onConfig = vi.fn((path: string) => calls.push(`onConfig ${path}`));
      const stderr = (text: string) => calls.push(`stderr ${text}`);

      const code = await runCli(['init', '--cwd', dir, '--loader', 'none'], {
        cwd: dir,
        stdout: () => undefined,
        stderr,
        onConfig,
      });

      expect(code).toBe(1);
      expect(onConfig).toHaveBeenCalledExactlyOnceWith(
        join(dir, 'package.json')
      );
      expect(calls[0]).toBe(`onConfig ${join(dir, 'package.json')}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("warns of a project EUI other than the Studio's, then prints the stack of a config that fails to run", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'isomer-studio-check-'));
    try {
      writeFileSync(join(dir, 'package.json'), '{"name":"pack"}');
      for (const [name, version] of [
        ['react', '18.3.1'],
        ['@elastic/isomer-runtime', '1.0.0'],
        ['@elastic/eui', '1.0.0'],
      ] as const) {
        mkdirSync(join(dir, 'node_modules', name), { recursive: true });
        writeFileSync(
          join(dir, 'node_modules', name, 'package.json'),
          JSON.stringify({ name, version, main: 'index.js' })
        );
        writeFileSync(join(dir, 'node_modules', name, 'index.js'), '');
      }
      const configPath = join(dir, 'isomer-studio.config.js');
      writeFileSync(configPath, 'module.exports = undefinedValue;\n');
      let printed = '';

      const code = await runCli(['check', '--cwd', dir, '--loader', 'none'], {
        cwd: dir,
        stdout: () => undefined,
        stderr: (text) => (printed += text),
        onConfig: () => undefined,
      });

      expect(code).toBe(1);
      expect(printed).toMatch(
        /^The Studio runs on the config's versions .*\n {2}@elastic\/eui: config 1\.0\.0, studio \d/
      );
      expect(printed).toContain(
        'ReferenceError: undefinedValue is not defined'
      );
      expect(printed).toContain(configPath);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
