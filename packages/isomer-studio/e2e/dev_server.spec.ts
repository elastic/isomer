/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { COMPILED_RESULT } from '../src/model/compile_jsx';
import { MAX_SOURCE_BYTES } from '../src/model/compose_link';

import type { StartedDev } from './studio_helpers';
import {
  CUSTOM_CONFIG,
  EDIT_ROUTE,
  EDITED_TEXT,
  editFirstString,
  exerciseApp,
  expect,
  expectMonacoReady,
  expectPngLoaded,
  expectSlackStyled,
  MAX_DEV_BODY_BYTES,
  navigateApp,
  packageDir,
  reactPreview,
  SKIP_DEV,
  startDev,
  test,
  watchProblems,
} from './studio_helpers';

test.describe('dev server', () => {
  test.skip(SKIP_DEV, 'STUDIO_DEV=0');

  let dev: StartedDev;

  test.beforeAll(async () => {
    dev = await startDev();
  });

  test.afterAll(() => {
    dev.child.removeAllListeners('close');
    dev.child.kill('SIGTERM');
  });

  test('compiles edits and rasterizes them on the server', async ({ page }) => {
    const problems = watchProblems(page);

    await page.goto(`${dev.url}${EDIT_ROUTE}`);
    await expectMonacoReady(page);
    await expectSlackStyled(page);
    await expectPngLoaded(page);

    const transformed = page.waitForResponse(
      (response) =>
        response.url().endsWith('/transform') &&
        response.request().method() === 'POST'
    );
    const rasterized = page.waitForResponse(
      (response) =>
        response.url().endsWith('/png') &&
        (response.request().postData() ?? '').includes(EDITED_TEXT)
    );
    await editFirstString(page);
    expect((await transformed).ok()).toBe(true);
    await expect(reactPreview(page)).toContainText(EDITED_TEXT);
    const png = await rasterized;
    expect(png.ok(), await png.text()).toBe(true);
    await expectPngLoaded(page);

    expect(problems).toEqual([]);
  });

  test('returns generic request errors and keeps diagnostics in server logs', async ({
    page,
  }) => {
    const cases = [
      [
        'png',
        'not-json-png-diagnostic',
        'Could not render PNG.',
        'PNG render failed:',
      ],
      [
        'pdf',
        'not-json-pdf-diagnostic',
        'Could not render PDF.',
        'PDF render failed:',
      ],
      [
        'transform',
        'const value = <div>',
        'Could not transform JSX.',
        'JSX transform failed:',
      ],
    ] as const;

    for (const [route, body, publicMessage, logMessage] of cases) {
      const response = await page.request.post(`${dev.url}${route}`, {
        data: body,
      });
      expect(response.status()).toBe(400);
      expect(await response.text()).toBe(publicMessage);
      await expect
        .poll(() => dev.output())
        .toMatch(new RegExp(`${logMessage} .+`));
      expect(dev.output()).not.toContain(publicMessage);
    }

    const artifacts = join(packageDir, '.artifacts');
    mkdirSync(artifacts, { recursive: true });
    const pageErrorDir = mkdtempSync(
      join(artifacts, 'isomer-studio-page-error-')
    );
    const pageConfig = join(pageErrorDir, 'isomer-studio.config.ts');
    writeFileSync(
      pageConfig,
      [
        "import { createIsomerRuntime } from '@elastic/isomer-runtime';",
        `import { componentsPack } from ${JSON.stringify(join(packageDir, 'src/fixtures/components_pack'))};`,
        '',
        'export default {',
        "  get title() { throw new Error('page-diagnostic-sentinel'); },",
        '  runtime: createIsomerRuntime({ packs: [componentsPack] }),',
        '};',
        '',
      ].join('\n')
    );
    let pageDev: StartedDev | undefined;
    try {
      const runningPageDev = await startDev(pageConfig);
      pageDev = runningPageDev;
      const response = await page.request.get(runningPageDev.url);
      expect(response.status()).toBe(500);
      expect(await response.text()).toBe('Could not render Studio page.');
      await expect
        .poll(() => runningPageDev.output())
        .toContain('page-diagnostic-sentinel');
      expect(runningPageDev.output()).not.toContain(
        'Could not render Studio page.'
      );
    } finally {
      if (pageDev) {
        pageDev.child.removeAllListeners('close');
        pageDev.child.kill('SIGTERM');
      }
      rmSync(pageErrorDir, { recursive: true, force: true });
    }
  });

  test('compiles any draft a link can carry and rasterizes a composition at the body limit', async ({
    page,
  }) => {
    const element = '<div />';
    const draft = `${' '.repeat(MAX_SOURCE_BYTES - element.length)}${element}`;
    const transformed = await page.request.post(`${dev.url}transform`, {
      data: `${COMPILED_RESULT} =\n${draft}`,
    });
    expect(transformed.status(), await transformed.text()).toBe(200);

    const posted = page.waitForRequest(
      (request) => request.url().endsWith('/png') && request.method() === 'POST'
    );
    await page.goto(`${dev.url}${EDIT_ROUTE}`);
    const composition = (await posted).postData() ?? '';
    const atLimit = Buffer.alloc(MAX_DEV_BODY_BYTES, ' ');
    atLimit.write(composition);
    const png = await page.request.post(`${dev.url}png`, { data: atLimit });
    expect(png.status(), await png.text()).toBe(200);
    expect(png.headers()['content-type']).toBe('image/png');
  });

  test('answers a body over 8 MiB with 413 and the limit', async ({ page }) => {
    // Two bytes a character: over the limit in bytes, under it in characters.
    const body = Buffer.from('é'.repeat(MAX_DEV_BODY_BYTES / 2 + 1));
    for (const route of ['transform', 'png', 'pdf']) {
      const response = await page.request.post(`${dev.url}${route}`, {
        data: body,
      });
      expect(response.status()).toBe(413);
      expect(await response.text()).toBe(
        'The request body is over the dev server’s 8 MiB limit.'
      );
    }
  });

  test('opens apps from Home, the nav and page links', async ({ page }) => {
    const problems = watchProblems(page);
    await navigateApp(page, dev.url);
    expect(problems).toEqual([]);
  });

  test('serves a deep-linked app and its CSS', async ({ page }) => {
    const problems = watchProblems(page);
    await exerciseApp(page, dev.url);
    expect(problems).toEqual([]);
  });

  test('downloads a deck as one PDF', async ({ page }) => {
    test.skip(CUSTOM_CONFIG, 'needs the repository slides pack');
    const problems = watchProblems(page);

    await page.goto(`${dev.url}#/app/decks/isomer-every-surface/1/0`);
    const downloaded = page.waitForEvent('download');
    await page
      .getByRole('button', { name: 'Download PDF', exact: true })
      .click();
    const download = await downloaded;
    expect(download.suggestedFilename()).toBe('isomer-every-surface.pdf');
    const path = await download.path();
    expect(readFileSync(path).subarray(0, 5).toString()).toBe('%PDF-');

    expect(problems).toEqual([]);
  });
});
