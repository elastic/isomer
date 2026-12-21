/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { Page } from '@playwright/test';

import { serveStatic } from './serve_static';
import {
  APP_ID,
  BASE,
  BROWSER_ONLY_SITE,
  CONFIG,
  EDIT_ROUTE,
  EDITED_TEXT,
  editFirstString,
  editor,
  expect,
  expectMonacoReady,
  pngPreview,
  reactPreview,
  runCli,
  SKIP_DEV,
  startDev,
  test,
  watchProblems,
} from './studio_helpers';

test.describe('browser-only', () => {
  let dir: string;
  // Beside `CONFIG`, so it resolves packages the same way; the fonts module must never load.
  const config = join(
    dirname(CONFIG),
    `.browser-only-${process.pid}.config.ts`
  );
  const writeConfig = (images: boolean) =>
    writeFileSync(
      config,
      `import config from ${JSON.stringify(CONFIG)};\nexport default { ...config, images: ${images}, imageFonts: './missing-fonts.ts' };\n`
    );
  const watchImageRequests = (page: Page) => {
    const urls: string[] = [];
    page.on('request', (request) => {
      if (/\/(png|pdf)(\/|$)/.test(new URL(request.url()).pathname)) {
        urls.push(request.url());
      }
    });
    return urls;
  };

  test.beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'isomer-browser-only-'));
  });

  test.beforeEach(() => writeConfig(false));

  test.afterAll(() => {
    rmSync(config, { force: true });
    rmSync(dir, { recursive: true, force: true });
    // Vite's dependency cache is per directory, so a later dev server on `CONFIG` would reuse this config's and re-optimize mid-load.
    rmSync(join(dirname(CONFIG), 'node_modules/.vite'), {
      recursive: true,
      force: true,
    });
  });

  test('static build loads no image backend and offers no PNGs or PDFs', async ({
    page,
  }) => {
    const trap = join(dir, 'no-images.cjs');
    writeFileSync(
      trap,
      [
        "const { Module } = require('node:module');",
        'const load = Module._load;',
        'Module._load = function (id, ...args) {',
        "  if (/isomer-image-takumi|@takumi-rs/.test(id)) throw new Error('Image backend loaded: ' + id);",
        '  return load.call(this, id, ...args);',
        '};',
      ].join('\n')
    );
    const nodeArgs = ['--require', trap];
    await runCli(['check', '--config', config], nodeArgs);
    await expect(
      runCli(['check', '--config', config, '--png'], nodeArgs)
    ).rejects.toThrow('--png conflicts with images: false');
    // CI tests the uploaded preview, built from the root config.
    const prebuilt = BROWSER_ONLY_SITE;
    const out = prebuilt ?? join(dir, 'site');
    const base = prebuilt ? '/studio/' : BASE;
    if (!prebuilt) {
      await runCli(
        ['build', '--config', config, '--out', out, '--base', base],
        nodeArgs
      );
    }
    expect(existsSync(join(out, 'png'))).toBe(false);

    const site = await serveStatic(out, base);
    try {
      const problems = watchProblems(page);
      const images = watchImageRequests(page);
      await page.goto(`${site.url}${EDIT_ROUTE}`);
      await expectMonacoReady(page);
      await editFirstString(page);
      await expect(reactPreview(page)).toContainText(EDITED_TEXT);
      await expect(pngPreview(page)).toHaveCount(0);

      await page.goto(`${site.url}#/app/${APP_ID}/`);
      await expect(page.locator('main').first()).toBeVisible();
      await expect(page.getByRole('button', { name: /PDF/ })).toHaveCount(0);
      expect(images).toEqual([]);
      expect(problems).toEqual([]);
    } finally {
      await site.close();
    }
  });

  test('dev hot-updates images, keeping the draft and route', async ({
    page,
  }) => {
    test.skip(SKIP_DEV, 'STUDIO_DEV=0');
    const dev = await startDev(config);
    const heading = page.getByRole('heading', { name: 'PNG', exact: true });
    try {
      for (const endpoint of ['png', 'pdf']) {
        const response = await page.request.post(`${dev.url}${endpoint}`, {
          data: '{}',
        });
        expect(response.status()).toBe(404);
        expect(await response.text()).toContain('images: false');
      }

      await page.goto(`${dev.url}${EDIT_ROUTE}`);
      await expectMonacoReady(page);
      const lines = editor(page).locator('.view-lines');
      await lines.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.insertText('{"type":"invalid","draft":"kept"}');
      const draft = await lines.innerText();
      await expect(heading).toHaveCount(0);

      writeConfig(true);
      await expect(heading).toBeAttached();
      await delay(100);
      writeConfig(false);
      await expect(heading).toHaveCount(0);
      await expect(lines).toHaveText(draft);
      expect(page.url()).toBe(`${dev.url}${EDIT_ROUTE}`);

      if (APP_ID === 'decks') {
        // A deck showing its PNG falls back to the slide when the PNG surface goes away.
        const output = page.getByRole('group', { name: 'Output' });
        const png = output.getByRole('button', { name: 'PNG', exact: true });
        await page.goto(`${dev.url}#/app/decks/isomer-every-surface/1/0`);
        await expect(
          page.locator('[data-test-subj="deckStage"]')
        ).toBeVisible();
        await delay(100);
        writeConfig(true);
        await png.click();
        await expect(
          page.locator('[data-test-subj="deckOutput"]')
        ).toBeVisible();
        await delay(100);
        writeConfig(false);
        await expect(png).toHaveCount(0);
        await expect(
          page.locator('[data-test-subj="deckStage"]')
        ).toBeVisible();
        await expect(
          output.getByRole('button', { name: 'Slide', exact: true })
        ).toHaveAttribute('aria-pressed', 'true');
      }
    } finally {
      dev.child.kill('SIGTERM');
    }
  });
});
