/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment node

import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';

import { runCli } from '../cli/run';

import { devViteConfig } from './dev_bundle';
import { loadStudioSetup, studioEsbuildTransforms } from './setup';
import { loadVite } from './vite';

describe('Studio setup', () => {
  it('applies setup transforms to the check CLI, dev browser, and static browser bundle', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-setup-')));
    try {
      const setupPath = join(root, 'setup.mjs');
      const configPath = join(root, 'config.mjs');
      writeFileSync(
        setupPath,
        `export default { transforms: {
        '.text': async ({ source }) => 'export const greeting = ' + JSON.stringify(source.trim())
      } };`
      );
      writeFileSync(join(root, 'hello.text'), ' hello from the host ');
      writeFileSync(
        join(root, 'nested.mjs'),
        "export { greeting } from './hello.text';"
      );
      writeFileSync(
        configPath,
        `import { greeting } from './nested.mjs';
        export default {
          title: greeting,
          runtime: {
            surfaces: {},
            packs: [],
            getCapabilities: () => ({ support: {} }),
          },
        };
      `
      );
      const react = join(root, 'node_modules/react');
      const reactDom = join(root, 'node_modules/react-dom');
      mkdirSync(react, { recursive: true });
      mkdirSync(reactDom, { recursive: true });
      writeFileSync(
        join(react, 'package.json'),
        '{"name":"react","version":"18.3.1"}'
      );
      writeFileSync(
        join(reactDom, 'server.js'),
        'exports.renderToString = () => "";'
      );
      const stdout = vi.fn();
      const stderr = vi.fn();
      await expect(
        runCli(['check', '--config', 'config.mjs', '--setup', 'setup.mjs'], {
          cwd: root,
          stdout,
          stderr,
        })
      ).resolves.toBe(0);
      expect(stderr).not.toHaveBeenCalled();
      expect(stdout).toHaveBeenCalledWith(
        expect.stringContaining('hello from the host')
      );

      const setup = await loadStudioSetup(setupPath);
      if (setup === undefined) {
        throw new Error('Missing setup');
      }

      const modules = await loadVite();
      const vite = await modules.vite.createServer(
        devViteConfig({ configPath, modules, setup })
      );
      try {
        const browserModule = await vite.transformRequest('/hello.text');
        expect(browserModule?.code).toContain('hello from the host');
      } finally {
        await vite.close();
      }

      const bundle = await build({
        entryPoints: [configPath],
        format: 'esm',
        platform: 'browser',
        bundle: true,
        write: false,
        plugins: [studioEsbuildTransforms(setup)],
      });
      expect(bundle.outputFiles[0]?.text).toContain('hello from the host');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
