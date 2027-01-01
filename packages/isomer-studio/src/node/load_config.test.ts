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
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';

import { parseCliArgs } from '../cli/args';
import type { StudioRuntimeInputs } from '../config';
import { componentsPack } from '../fixtures/components_pack';

import {
  assertSingleEui,
  assertSingleReact,
  createStudioImporter,
  euiVersionWarning,
  loadStudioConfig,
  nearestTsconfig,
  resolveConfigPath,
  studioConfigFrom,
} from './load_config';
import { resolveStylesheetFiles } from './stylesheet_files';

let root: string;

const write = (path: string, contents: string) => {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
  return file;
};

const fakePackage = (
  dir: string,
  name: string,
  files: Record<string, string> = {},
  version = '1.0.0'
) => {
  write(
    join(dir, 'package.json'),
    JSON.stringify({ name, version, main: 'index.js' })
  );
  write(join(dir, 'index.js'), 'module.exports = {};\n');
  Object.entries(files).forEach(([file, contents]) =>
    write(join(dir, file), contents)
  );
};

const fakeReact = (
  dir = 'node_modules/react',
  files: Record<string, string> = {},
  version = '18.3.1'
) => fakePackage(dir, 'react', files, version);

const JSX_RUNTIME = `exports.jsx = (type, props) => ({ type, props });
exports.jsxs = exports.jsx;
exports.Fragment = 'fragment';
`;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'isomer-studio-load-')));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('resolveConfigPath', () => {
  it('finds a default name in the directory', () => {
    const config = write('pack/isomer-studio.config.tsx', '');
    expect(resolveConfigPath(join(root, 'pack'))).toBe(config);
  });

  it('resolves --config against --cwd', () => {
    const config = write('pack/studio/custom.config.ts', '');
    const args = parseCliArgs(
      ['check', '--cwd', 'pack', '--config', 'studio/custom.config.ts'],
      root
    );
    if (args.command === 'help') {
      throw new Error('Expected the check command.');
    }
    expect(resolveConfigPath(args.cwd, args.config)).toBe(config);
  });

  it('says what it looked for when there is no config', () => {
    expect(() => resolveConfigPath(root)).toThrow(
      `No Studio config in ${root}. Run \`npx @elastic/isomer-studio init\` to create one, or pass --config.`
    );
    expect(() => resolveConfigPath(root, 'missing.ts')).toThrow(
      `No Studio config at ${join(root, 'missing.ts')}.`
    );
  });
});

describe('loadStudioConfig', () => {
  beforeEach(() => {
    fakeReact('node_modules/react', { 'jsx-runtime.js': JSX_RUNTIME });
    fakePackage(
      'node_modules/@elastic/isomer-runtime',
      '@elastic/isomer-runtime'
    );
  });

  it.each([
    ['an ES module', 'module'],
    ['a CommonJS', 'commonjs'],
  ])(
    'compiles TypeScript and JSX with the nearest tsconfig in %s project',
    async (_kind, type) => {
      write('package.json', JSON.stringify({ name: 'consumer', type }));
      write(
        'tsconfig.json',
        JSON.stringify({ compilerOptions: { jsx: 'react-jsx' } })
      );
      write(
        'src/badge.tsx',
        'export const badge: { type: unknown } = <strong>Fixture</strong>;\n'
      );
      const configPath = write(
        'isomer-studio.config.ts',
        `import { badge } from './src/badge';

interface Config {
  title: string;
  runtime: { surfaces: Record<string, unknown> };
}

const config: Config = { title: String(badge.type), runtime: { surfaces: {} } };
export default config;
`
      );

      const config = await loadStudioConfig(configPath);

      expect(config.title).toBe('strong');
      expect(nearestTsconfig(configPath)).toBe(join(root, 'tsconfig.json'));
    }
  );

  it('imports the config and a module it names into one module graph', async () => {
    write('package.json', JSON.stringify({ name: 'consumer', type: 'module' }));
    write('tsconfig.json', '{}');
    write('src/shared.ts', 'export const shared: number = Math.random();\n');
    const fontsPath = write(
      'fonts.ts',
      "export { shared as default } from './src/shared';\n"
    );
    const configPath = write(
      'isomer-studio.config.ts',
      `import { shared } from './src/shared';

export default { title: 'Shared', runtime: { surfaces: {} }, shared };
`
    );
    const importModule = createStudioImporter(configPath);

    const config = await loadStudioConfig(configPath, { importModule });

    expect(await importModule(fontsPath)).toHaveProperty(
      'default',
      Reflect.get(config, 'shared')
    );
  });

  it('imports a JavaScript config with no loader, unwrapping a CommonJS default', async () => {
    const configPath = write(
      'isomer-studio.config.cjs',
      'exports.default = { title: "CommonJS", runtime: { surfaces: {} } };\n'
    );
    const config = await loadStudioConfig(configPath, { loader: 'none' });
    expect(config.title).toBe('CommonJS');
  });

  it('imports a config exported as `studioConfig`, with no default export', async () => {
    const configPath = write(
      'isomer-studio.config.mjs',
      'export const studioConfig = { title: "Named", runtime: { surfaces: {} } };\n'
    );
    const config = await loadStudioConfig(configPath, { loader: 'none' });
    expect(config.title).toBe('Named');
  });

  it('imports a CommonJS `studioConfig` export', async () => {
    const configPath = write(
      'isomer-studio.config.cjs',
      'exports.studioConfig = { title: "CommonJS named", runtime: { surfaces: {} } };\n'
    );
    const config = await loadStudioConfig(configPath, { loader: 'none' });
    expect(config.title).toBe('CommonJS named');
  });

  it('prefers the default export to `studioConfig`', async () => {
    const configPath = write(
      'isomer-studio.config.mjs',
      `export const studioConfig = { title: "Named", runtime: { surfaces: {} } };
export default { title: "Default", runtime: { surfaces: {} } };
`
    );
    const config = await loadStudioConfig(configPath, { loader: 'none' });
    expect(config.title).toBe('Default');
  });

  it('rejects a default export that is not a Studio config', async () => {
    const configPath = write(
      'isomer-studio.config.mjs',
      'export default { title: "No runtime" };\n'
    );
    await expect(
      loadStudioConfig(configPath, { loader: 'none' })
    ).rejects.toThrow(
      `${configPath} must default-export, or export as \`studioConfig\`, a Studio config: { runtime, ... } or { presets, ... }.`
    );
  });

  it('rejects an images value that is not a boolean', async () => {
    const configPath = write(
      'isomer-studio.config.mjs',
      'export default { runtime: { surfaces: {} }, images: "false" };\n'
    );
    await expect(
      loadStudioConfig(configPath, { loader: 'none' })
    ).rejects.toThrow(
      `${configPath}: images must be a boolean; PNGs and PDFs are off.`
    );
  });

  it('loads stylesheet files that resolve from the config to CSS, through package exports too', async () => {
    fakePackage('node_modules/charts', 'charts');
    write(
      'node_modules/charts/package.json',
      JSON.stringify({
        name: 'charts',
        exports: {
          '.': './index.js',
          './theme_light.css': './dist/light.css',
          './theme_dark.css': './dist/dark.css',
        },
      })
    );
    write('node_modules/charts/dist/light.css', '.light {}');
    write('node_modules/charts/dist/dark.css', '.dark {}');
    write('preview.css', '.preview {}');
    const configPath = write(
      'isomer-studio.config.mjs',
      `export default { runtime: { surfaces: {} }, stylesheetFiles: [${JSON.stringify(
        { light: 'charts/theme_light.css', dark: 'charts/theme_dark.css' }
      )}, './preview.css'] };\n`
    );
    const config = await loadStudioConfig(configPath, { loader: 'none' });
    const preview = join(root, 'preview.css');
    expect(resolveStylesheetFiles(config, configPath)).toEqual([
      {
        light: join(root, 'node_modules/charts/dist/light.css'),
        dark: join(root, 'node_modules/charts/dist/dark.css'),
      },
      { light: preview, dark: preview },
    ]);
  });

  it.each([
    [
      '[3]',
      'stylesheetFiles[0] must be a module path, { light, dark } module paths, or { css }.',
    ],
    [
      '["./missing.css"]',
      'stylesheetFiles[0] ("./missing.css") does not resolve from the config.',
    ],
    [
      '[{ light: "./theme.css", dark: "./theme.js" }]',
      'stylesheetFiles[0] ("./theme.js") resolves to',
    ],
  ])(
    'rejects stylesheetFiles %s and names the entry',
    async (files, message) => {
      write('theme.css', '');
      write('theme.js', '');
      const configPath = write(
        'isomer-studio.config.mjs',
        `export default { runtime: { surfaces: {} }, stylesheetFiles: ${files} };\n`
      );
      await expect(
        loadStudioConfig(configPath, { loader: 'none' })
      ).rejects.toThrow(`${configPath}: ${message}`);
    }
  );
});

describe('studioConfigFrom presets', () => {
  it('loads a config of presets alone, with the runtime their packs make, required from the config', () => {
    const config = studioConfigFrom(
      {
        default: { presets: [{ name: 'Components', packs: [componentsPack] }] },
      },
      // Beside the Studio, where the workspace's runtime resolves.
      fileURLToPath(new URL('../../isomer-studio.config.ts', import.meta.url))
    );
    expect(config.runtime.primitives.map(({ type }) => type)).toContain(
      'callout'
    );
  });

  it('loads a config whose runtime is a function, without presets', () => {
    const config = studioConfigFrom(
      {
        default: {
          runtime: ({ packs }: StudioRuntimeInputs) =>
            createIsomerRuntime<unknown, StyledRenderContext>({
              packs: [...packs, componentsPack],
            }),
        },
      },
      '/pack/isomer-studio.config.ts'
    );
    expect(config.runtime.primitives.map(({ type }) => type)).toContain(
      'callout'
    );
  });

  it('names the config and each preset problem', () => {
    expect(() =>
      studioConfigFrom(
        { default: { presets: [{ name: 'Empty' }, { title: 'No name' }] } },
        '/pack/isomer-studio.config.ts'
      )
    ).toThrow(
      [
        '/pack/isomer-studio.config.ts has invalid presets:',
        '  presets[1] must be a Studio preset with a name.',
        '  The config needs a runtime, or presets that bring packs.',
      ].join('\n')
    );
  });
});

describe('studio apps', () => {
  beforeEach(() => {
    fakeReact();
    fakePackage(
      'node_modules/@elastic/isomer-runtime',
      '@elastic/isomer-runtime'
    );
  });

  it('accepts valid apps', async () => {
    const configPath = write(
      'isomer-studio.config.mjs',
      `export default {
  runtime: { surfaces: {} },
  apps: [{ id: 'deck', title: 'Deck', icon: { svg: '<svg/>' }, load: () => import('./app.mjs') }],
};
`
    );
    const config = await loadStudioConfig(configPath, { loader: 'none' });
    expect(config.apps?.map(({ id }) => id)).toEqual(['deck']);
  });

  it('names every invalid app', async () => {
    const configPath = write(
      'isomer-studio.config.mjs',
      `export default {
  runtime: { surfaces: {} },
  apps: [
    { id: 'deck', title: 'Deck', load: () => null },
    { id: 'deck', title: '', load: 'app.tsx' },
    { id: 'Bad Id', title: 'Bad', load: () => null, icon: '<svg/>' },
    null,
  ],
};
`
    );
    await expect(
      loadStudioConfig(configPath, { loader: 'none' })
    ).rejects.toThrow(
      [
        `${configPath} has invalid apps:`,
        '  apps[1] ("deck"): id is used by an earlier app.',
        '  apps[1] ("deck"): title must be a non-empty string.',
        '  apps[1] ("deck"): load must be a function.',
        '  apps[2] ("Bad Id"): id must match ^[a-z][a-z0-9-]*$.',
        '  apps[2] ("Bad Id"): icon must be { svg: string }.',
        '  apps[3] must be an object.',
      ].join('\n')
    );
  });

  it("loads a config whose EUI is not the Studio's version", async () => {
    fakePackage('node_modules/@elastic/eui', '@elastic/eui');
    const configPath = write(
      'plain.config.mjs',
      'export default { runtime: { surfaces: {} } };\n'
    );
    await expect(
      loadStudioConfig(configPath, { loader: 'none' })
    ).resolves.toMatchObject({ runtime: { surfaces: {} } });
  });

  it.each([
    ['without apps', 'export default { runtime: { surfaces: {} } };'],
    [
      'with apps',
      `export default {
  runtime: { surfaces: {} },
  apps: [{ id: 'deck', title: 'Deck', icon: { svg: '<svg/>' }, load: () => null }],
};`,
    ],
  ])(
    'rejects different EUI copies for an in-project Studio %s',
    async (_apps, source) => {
      write('package.json', '{}');
      const studioDir = join(root, 'studio');
      write(
        'studio/package.json',
        JSON.stringify({
          name: '@elastic/isomer-studio',
          dependencies: {
            '@elastic/eui': '124.0.0',
            '@elastic/eui-theme-borealis': '8.4.0',
            '@emotion/react': '11.14.0',
          },
        })
      );
      fakePackage(
        'studio/node_modules/@elastic/eui',
        '@elastic/eui',
        {},
        '124.0.0'
      );
      fakePackage(
        'studio/node_modules/@elastic/eui-theme-borealis',
        '@elastic/eui-theme-borealis',
        {},
        '8.4.0'
      );
      fakePackage(
        'studio/node_modules/@emotion/react',
        '@emotion/react',
        {},
        '11.14.0'
      );
      fakePackage('node_modules/@elastic/eui', '@elastic/eui', {}, '124.1.0');
      fakePackage(
        'node_modules/@elastic/eui-theme-borealis',
        '@elastic/eui-theme-borealis'
      );
      fakePackage('node_modules/@emotion/react', '@emotion/react');
      const configPath = write('isomer-studio.config.mjs', `${source}\n`);

      await expect(
        loadStudioConfig(configPath, { loader: 'none', studioDir })
      ).rejects.toThrow(
        [
          'The Studio config and the Studio installed beside it resolve different copies of packages they share:',
          '  @elastic/eui',
          `    config: 124.1.0 at ${join(root, 'node_modules/@elastic/eui')}`,
          `    studio: 124.0.0 at ${join(root, 'studio/node_modules/@elastic/eui')}`,
        ].join('\n')
      );
    }
  );

  it('rejects apps that are not an array', async () => {
    const configPath = write(
      'isomer-studio.config.mjs',
      'export default { runtime: { surfaces: {} }, apps: {} };\n'
    );
    await expect(
      loadStudioConfig(configPath, { loader: 'none' })
    ).rejects.toThrow('apps must be an array.');
  });
});

describe('assertSingleEui', () => {
  const studioDir = () => {
    write(
      'studio/package.json',
      JSON.stringify({
        name: '@elastic/isomer-studio',
        dependencies: {
          '@elastic/eui': '1.0.0',
          '@emotion/react': '1.0.0',
          moment: '2.0.0',
        },
        peerDependencies: { react: '^18.2.0' },
      })
    );
    return join(root, 'studio');
  };

  it("passes when the config's own copies are the Studio's versions", () => {
    const studio = studioDir();
    fakePackage('studio/node_modules/@elastic/eui', '@elastic/eui');
    fakePackage('app/node_modules/@elastic/eui', '@elastic/eui');
    fakePackage('app/node_modules/@emotion/react', '@emotion/react');
    expect(() =>
      assertSingleEui(write('app/isomer-studio.config.ts', ''), studio)
    ).not.toThrow();
  });

  it('needs one copy when the Studio is installed inside the project', () => {
    const studio = studioDir();
    write('package.json', '{}');
    fakePackage('node_modules/@elastic/eui', '@elastic/eui');
    fakePackage('node_modules/@emotion/react', '@emotion/react');
    fakePackage('studio/node_modules/@elastic/eui', '@elastic/eui');
    const configPath = write('isomer-studio.config.ts', '');

    expect(() => assertSingleEui(configPath, studio)).toThrow(
      [
        '  @elastic/eui',
        `    config: 1.0.0 at ${join(root, 'node_modules/@elastic/eui')}`,
        `    studio: 1.0.0 at ${join(root, 'studio/node_modules/@elastic/eui')}`,
      ].join('\n')
    );
  });

  it("passes when a Studio inside the project reaches the config's copies", () => {
    const studio = studioDir();
    write('package.json', '{}');
    fakePackage('node_modules/@elastic/eui', '@elastic/eui');
    fakePackage('node_modules/@emotion/react', '@emotion/react');
    expect(() =>
      assertSingleEui(write('isomer-studio.config.ts', ''), studio)
    ).not.toThrow();
  });

  it('passes when the config resolves newer versions than the Studio was released with', () => {
    const studio = studioDir();
    fakePackage('app/node_modules/@elastic/eui', '@elastic/eui', {}, '2.0.0');
    fakePackage(
      'app/node_modules/@emotion/react',
      '@emotion/react',
      {},
      '1.1.0'
    );
    expect(() =>
      assertSingleEui(write('app/isomer-studio.config.ts', ''), studio)
    ).not.toThrow();
  });

  it('names the shared packages and the versions to install when the copies differ', () => {
    const studio = studioDir();
    write('package.json', '{}');
    fakePackage('node_modules/@elastic/eui', '@elastic/eui', {}, '2.0.0');
    fakePackage('studio/node_modules/@elastic/eui', '@elastic/eui');
    fakePackage(
      'node_modules/@elastic/eui-theme-borealis',
      '@elastic/eui-theme-borealis'
    );
    fakePackage(
      'studio/node_modules/@elastic/eui-theme-borealis',
      '@elastic/eui-theme-borealis'
    );
    const configPath = write('isomer-studio.config.ts', '');

    expect(() => assertSingleEui(configPath, studio)).toThrow(
      [
        'The Studio config and the Studio installed beside it resolve different copies of packages they share:',
        '  @elastic/eui',
        `    config: 2.0.0 at ${join(root, 'node_modules/@elastic/eui')}`,
        `    studio: 1.0.0 at ${join(root, 'studio/node_modules/@elastic/eui')}`,
        '  @elastic/eui-theme-borealis',
        `    config: 1.0.0 at ${join(root, 'node_modules/@elastic/eui-theme-borealis')}`,
        `    studio: (not a dependency) at ${join(root, 'studio/node_modules/@elastic/eui-theme-borealis')}`,
        "Install one copy of each for both, for example by deduplicating your lockfile, with EUI's peers resolved alike: @elastic/eui@1.0.0, react@^18.2.0, react-dom, @emotion/react@1.0.0, @emotion/css, @elastic/eui-theme-borealis, @elastic/datemath, moment@2.0.0.",
      ].join('\n')
    );
  });
});

describe('euiVersionWarning', () => {
  const studioDir = () => {
    write(
      'studio/package.json',
      JSON.stringify({
        name: '@elastic/isomer-studio',
        dependencies: {
          '@elastic/eui': '124.0.0',
          '@elastic/eui-theme-borealis': '8.4.0',
          '@emotion/react': '11.14.0',
        },
      })
    );
    return join(root, 'studio');
  };

  it.each(['124.1.0', '125.0.0'])(
    "names EUI %s and the Studio's version",
    (version) => {
      const studio = studioDir();
      fakePackage('app/node_modules/@elastic/eui', '@elastic/eui', {}, version);
      fakePackage(
        'app/node_modules/@emotion/react',
        '@emotion/react',
        {},
        '11.14.0'
      );
      expect(
        euiVersionWarning(write('app/isomer-studio.config.ts', ''), studio)
      ).toBe(
        [
          "The Studio runs on the config's versions of packages it shares with it, which differ from the versions it was released with:",
          `  @elastic/eui: config ${version}, studio 124.0.0`,
        ].join('\n')
      );
    }
  );

  it("is silent when the config resolves the Studio's versions or none", () => {
    const studio = studioDir();
    fakePackage('app/node_modules/@elastic/eui', '@elastic/eui', {}, '124.0.0');
    expect(
      euiVersionWarning(write('app/isomer-studio.config.ts', ''), studio)
    ).toBeUndefined();
  });
});

describe('assertSingleReact', () => {
  it('passes when the config and the runtime share React', () => {
    fakeReact();
    fakePackage(
      'node_modules/@elastic/isomer-runtime',
      '@elastic/isomer-runtime'
    );
    expect(() =>
      assertSingleReact(write('isomer-studio.config.ts', ''))
    ).not.toThrow();
  });

  it('names both copies when the runtime resolves its own React', () => {
    fakeReact();
    fakePackage(
      'node_modules/@elastic/isomer-runtime',
      '@elastic/isomer-runtime'
    );
    fakeReact('node_modules/@elastic/isomer-runtime/node_modules/react');
    const configPath = write('isomer-studio.config.ts', '');

    expect(() => assertSingleReact(configPath)).toThrow(
      [
        'The Studio config and @elastic/isomer-runtime resolve different copies of React:',
        `  config:  ${join(root, 'node_modules/react')}`,
        `  runtime: ${join(root, 'node_modules/@elastic/isomer-runtime/node_modules/react')}`,
        'Install one React for both, for example by deduplicating your lockfile.',
      ].join('\n')
    );
  });

  it('fails when React is not installed beside the config', () => {
    const configPath = write('isomer-studio.config.ts', '');
    expect(() => assertSingleReact(configPath)).toThrow(
      `React is not installed where the Studio config is: ${configPath}. Install react@18 and react-dom@18.`
    );
  });

  it('fails when the config resolves a React other than 18', () => {
    fakeReact('node_modules/react', {}, '19.1.0');
    const configPath = write('isomer-studio.config.ts', '');
    expect(() => assertSingleReact(configPath)).toThrow(
      `Isomer Studio needs React 18, which EUI requires; ${configPath} resolves React 19.1.0.`
    );
  });
});
