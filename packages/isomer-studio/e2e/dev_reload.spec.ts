/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { StartedDev } from './studio_helpers';
import {
  CUSTOM_CONFIG,
  expect,
  packageDir,
  SKIP_DEV,
  startDev,
  test,
} from './studio_helpers';

test.describe('dev server reload', () => {
  test.skip(SKIP_DEV || CUSTOM_CONFIG, 'needs the repository fixture pack');

  // Inside the package, so the config resolves React and the runtime, but outside `node_modules`, which the dev server does not watch.
  let dir: string;
  let dev: StartedDev;

  const writeOptions = async (
    title: string,
    framed: boolean,
    images = true,
    featured?: unknown
  ) => {
    // Vite ignores another write to the same file within its 50ms watcher debounce.
    await delay(100);
    writeFileSync(
      join(dir, 'options.ts'),
      `export const title = ${JSON.stringify(title)};\nexport const framed = ${framed};\nexport const images = ${images};\nexport const featured = ${JSON.stringify(featured)};\n`
    );
  };

  const writeFonts = (exported: string) =>
    writeFileSync(join(dir, 'fonts.ts'), `export default ${exported};\n`);

  test.beforeAll(async () => {
    const artifacts = join(packageDir, '.artifacts');
    mkdirSync(artifacts, { recursive: true });
    dir = mkdtempSync(join(artifacts, 'isomer-studio-reload-'));
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ type: 'commonjs' })
    );
    await writeOptions('Before reload', false);
    writeFonts('[]');
    writeFileSync(
      join(dir, 'counter.ts'),
      [
        "import { createElement, useState } from 'react';",
        '',
        'const Counter = () => {',
        '  const [count, setCount] = useState(0);',
        "  return createElement('button', { type: 'button', onClick: () => setCount(count + 1) }, `Count ${count}`);",
        '};',
        '',
        'export default Counter;',
        '',
      ].join('\n')
    );
    writeFileSync(
      join(dir, 'isomer-studio.config.ts'),
      [
        "import { createElement } from 'react';",
        "import { createIsomerRuntime } from '@elastic/isomer-runtime';",
        `import { componentsPack } from ${JSON.stringify(join(packageDir, 'src/fixtures/components_pack'))};`,
        "import { featured, framed, images, title } from './options';",
        '',
        'const card = {',
        '  defaultWidth: 320,',
        '  theme: { light: undefined, dark: undefined },',
        '  estimateHeight: () => 100,',
        "  wrap: (_header: unknown, body: unknown) => createElement('div', null, body),",
        '};',
        '',
        'export default {',
        '  title,',
        '  images,',
        '  featured,',
        "  apps: [{ id: 'counter', title: 'Counter', load: () => import('./counter') }],",
        "  imageFonts: './fonts.ts',",
        '  runtime: createIsomerRuntime({',
        '    packs: [componentsPack],',
        '    ...(framed ? { frames: { card } } : {}),',
        '  }),',
        '};',
        '',
      ].join('\n')
    );
    dev = await startDev(join(dir, 'isomer-studio.config.ts'));
  });

  test.afterAll(() => {
    dev.child.removeAllListeners('close');
    dev.child.kill('SIGTERM');
    rmSync(dir, { recursive: true, force: true });
  });

  test('hot-updates the page and the server-side config when a pack module changes', async ({
    page,
  }) => {
    const composition = {
      type: 'view',
      body: [{ type: 'callout', body: 'Reloaded.' }],
      theme: 'light',
    };
    const postPng = () =>
      page.request.post(`${dev.url}png`, { data: composition });

    await page.goto(dev.url);
    await expect(page).toHaveTitle('Before reload');
    expect((await postPng()).status()).toBe(404);
    await page.evaluate(() => {
      document.documentElement.dataset.mounted = 'once';
    });

    await writeOptions('After reload', true);

    await expect(page).toHaveTitle('After reload', { timeout: 60_000 });
    await expect(page.getByText('After reload').first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.dataset.mounted)
    ).toBe('once');
    const png = await postPng();
    expect(png.status(), await png.text()).toBe(200);
    expect(png.headers()['content-type']).toBe('image/png');
  });

  test('keeps an open app mounted when a pack module changes', async ({
    page,
  }) => {
    await page.goto(`${dev.url}#/app/counter/`);
    await page.getByRole('button', { name: 'Count 0' }).click();
    await expect(page.getByRole('button', { name: 'Count 1' })).toBeVisible();

    await writeOptions('App reload', false);

    await expect(page).toHaveTitle('Counter · App reload', { timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Count 1' })).toBeVisible();
  });

  test('re-imports `imageFonts` when it changes, and recovers from a bad export', async ({
    page,
  }) => {
    const postPdf = async () => {
      const response = await page.request.post(`${dev.url}pdf`, {
        data: {
          compositions: [
            { type: 'view', body: [{ type: 'divider' }], theme: 'light' },
          ],
        },
      });
      return `${response.status()} ${response.ok() ? '' : await response.text()}`;
    };

    await page.goto(dev.url);
    await writeOptions('Fonts reload', true);
    await expect(page).toHaveTitle('Fonts reload', { timeout: 60_000 });
    await expect.poll(postPdf).toBe('200 ');

    const fontErrors = () =>
      dev.output().split('must default-export an array of takumi font loaders')
        .length - 1;
    await page.goto(`${dev.url}#/app/counter/`);
    await writeOptions('Fonts config only', true);
    await expect(page).toHaveTitle('Counter · Fonts config only', {
      timeout: 60_000,
    });
    writeFonts('"changed after config reload"');
    await expect
      .poll(postPdf, { timeout: 60_000 })
      .toBe('400 Could not render PDF.');
    expect(fontErrors()).toBeGreaterThan(0);
    await delay(100);
    writeFonts('[]');
    await expect.poll(postPdf, { timeout: 60_000 }).toBe('200 ');

    await writeOptions('Fonts disabled', true, false);
    await expect(page).toHaveTitle('Counter · Fonts disabled', {
      timeout: 60_000,
    });
    expect(await postPdf()).toContain('404');
    const errorsBefore = fontErrors();
    writeFonts('"not a list"');
    await delay(100);
    await writeOptions('Fonts enabled', true);
    await expect(page).toHaveTitle('Counter · Fonts enabled', {
      timeout: 60_000,
    });
    await expect
      .poll(postPdf, { timeout: 60_000 })
      .toBe('400 Could not render PDF.');
    expect(fontErrors()).toBeGreaterThan(errorsBefore);

    // Vite's watcher drops a change within 50ms of the last one to the same file, and the 400 can arrive sooner.
    await delay(100);
    writeFonts('[]');
    await expect.poll(postPdf, { timeout: 60_000 }).toBe('200 ');
  });

  test('features a repeated type once, and none from a value that is not an array, without remounting Home', async ({
    page,
  }) => {
    const home = page.getByRole('region', { name: 'Featured primitives' });
    const featuredTypes = () =>
      page
        .getByTestId('featured-primitive')
        .evaluateAll((cards) =>
          cards.map(
            (card) =>
              card
                .querySelector('a[href^="#/docs/"]')
                ?.getAttribute('href')
                ?.split('/')[2]
          )
        );

    await page.goto(dev.url);
    await expect(home).toBeVisible();
    await page.getByTestId('home').evaluate((element) => {
      element.dataset.mounted = 'featured';
    });

    await writeOptions('Featured repeat', false, true, [
      'callout',
      'statGroup',
      'callout',
    ]);
    await expect(page).toHaveTitle('Featured repeat', { timeout: 60_000 });
    await expect(
      page
        .getByText('featured[2] ("callout") repeats an earlier entry.')
        .first()
    ).toBeVisible();
    expect(await featuredTypes()).toEqual(['callout', 'statGroup']);

    await writeOptions('Featured number', false, true, 7);
    await expect(page).toHaveTitle('Featured number', { timeout: 60_000 });
    await expect(
      page.getByText('featured must be an array of primitive types.').first()
    ).toBeVisible();
    await expect(home).toBeVisible();
    expect(await featuredTypes()).toEqual([]);
    await expect(page.getByTestId('home')).toHaveAttribute(
      'data-mounted',
      'featured'
    );

    await page
      .getByTestId('home')
      .getByRole('link', { name: 'Compose' })
      .click();
    const workbench = page.getByRole('region', {
      name: 'Composition workbench',
    });
    await expect(workbench.getByText('Valid', { exact: true })).toBeVisible();
  });
});
