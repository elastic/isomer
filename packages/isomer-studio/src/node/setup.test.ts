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
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';

import { runCli } from '../cli/run';

import { devViteConfig } from './dev_bundle';
import { loadStudioSetup, studioEsbuildTransforms } from './setup';
import { loadVite } from './vite';

const TEXT_SETUP = `export default {
  transforms: {
    '.text': ({ source }) => 'export default ' + JSON.stringify(source.trim()),
  },
  transformPackages: ['text-pack'],
};`;

/** A project whose React resolves, as `check` requires. */
const project = (): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-setup-')));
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
  writeFileSync(join(root, 'setup.mjs'), TEXT_SETUP);
  return root;
};

const configTitled = (title: string, imports: string): string =>
  `${imports}
export default {
  title: ${title},
  runtime: { surfaces: {}, packs: [], getCapabilities: () => ({ support: {} }) },
};
`;

describe('Studio setup', () => {
  it('prebundles nothing from a transform package, which Vite serves through the transforms', async () => {
    const root = project();
    try {
      const pack = join(root, 'node_modules/text-pack');
      mkdirSync(pack, { recursive: true });
      writeFileSync(
        join(pack, 'package.json'),
        '{"name":"text-pack","type":"module","exports":"./index.js"}'
      );
      writeFileSync(
        join(pack, 'index.js'),
        "export { default as greeting } from './greeting.text';"
      );
      writeFileSync(join(pack, 'greeting.text'), 'hello from a package');
      const configPath = join(root, 'config.mjs');
      writeFileSync(
        configPath,
        configTitled('greeting', "import { greeting } from 'text-pack';")
      );
      const setup = await loadStudioSetup(join(root, 'setup.mjs'));
      const modules = await loadVite();
      const server = createServer();
      const config = await modules.vite.resolveConfig(
        {
          ...devViteConfig({ configPath, server, modules, setup }),
          logLevel: 'silent',
          // The config alone, not the Studio's own browser modules.
          build: { rolldownOptions: { input: [configPath] } },
        },
        'serve'
      );

      const { optimized } = await modules.vite.optimizeDeps(config, true);
      expect(Object.keys(optimized)).not.toContain('text-pack');

      const vite = await modules.vite.createServer(
        devViteConfig({ configPath, server, modules, setup })
      );
      try {
        const runner = modules.vite.createServerModuleRunner(
          vite.environments.ssr,
          { hmr: false }
        );
        const imported = await runner.import<{ default: { title: string } }>(
          configPath
        );
        expect(imported.default.title).toBe('hello from a package');
        await runner.close();
      } finally {
        await vite.close();
        server.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('loads a local CommonJS helper natively, as the default loader does', async () => {
    const root = project();
    try {
      writeFileSync(
        join(root, 'helper.cjs'),
        "module.exports = { greeting: require('node:path').join('from', 'cjs') };"
      );
      writeFileSync(
        join(root, 'config.mjs'),
        configTitled(
          'helper.greeting + greeting',
          "import helper, { greeting } from './helper.cjs';"
        )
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
        expect.stringContaining(join('from', 'cjs').repeat(2))
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['.svg', '.css', '.cjs', '.json', '.txt'])(
    'rejects a transform for %s, which Studio already loads',
    async (extension) => {
      const root = project();
      try {
        writeFileSync(
          join(root, 'owned.mjs'),
          `export default { transforms: { '${extension}': () => '' } };`
        );
        await expect(loadStudioSetup(join(root, 'owned.mjs'))).rejects.toThrow(
          `Studio already loads ${extension} files`
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  );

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
