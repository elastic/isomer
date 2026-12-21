/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { Page } from '@playwright/test';

import {
  CUSTOM_CONFIG,
  editor,
  expect,
  expectMonacoReady,
  expectPngLoaded,
  layoutOf,
  packageDir,
  SKIP_DEV,
  startDev,
  test,
} from './studio_helpers';

test.describe('preview layout', () => {
  test.skip(SKIP_DEV || CUSTOM_CONFIG, 'needs the repository fixture pack');

  let dir: string;
  let dev: { url: string; child: ChildProcess };

  test.beforeAll(async () => {
    const artifacts = join(packageDir, '.artifacts');
    mkdirSync(artifacts, { recursive: true });
    dir = mkdtempSync(join(artifacts, 'isomer-studio-layout-'));
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ type: 'commonjs' })
    );
    writeFileSync(
      join(dir, 'isomer-studio.config.ts'),
      [
        "import { createElement } from 'react';",
        "import { createIsomerRuntime } from '@elastic/isomer-runtime';",
        `import { componentsPack } from ${JSON.stringify(join(packageDir, 'src/fixtures/components_pack'))};`,
        '',
        'const card = {',
        '  defaultWidth: 480,',
        "  sizing: 'content' as const,",
        '  theme: { light: undefined, dark: undefined },',
        '  estimateHeight: () => 100,',
        "  wrap: (_header: unknown, body: unknown) => createElement('div', { style: { padding: 16, background: '#ffffff' } }, body),",
        '};',
        '',
        'export default {',
        "  title: 'Layout',",
        '  runtime: createIsomerRuntime({ packs: [componentsPack], frames: { card } }),',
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

  /** Replaces the editor's composition with its body repeated `times` times. */
  const repeatBody = async (page: Page, times: number) => {
    const source = (await editor(page).locator('.view-lines').innerText())
      .replace(/\s+/g, ' ')
      .replace(/>\s+</g, '><');
    const [, open = '', body = '', close = ''] =
      /^(<Composition[^>]*>)(.*)(<\/Composition>)$/.exec(source.trim()) ?? [];
    expect(body).not.toBe('');
    await editor(page).locator('.view-lines').click();
    await expect(async () => {
      await page.keyboard.press('Control+A');
      await expect(editor(page).locator('.selected-text').first()).toBeVisible({
        timeout: 1000,
      });
    }).toPass();
    await page.keyboard.insertText(`${open}${body.repeat(times)}${close}`);
  };

  test('fits a short render to its card, inset from the edges', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    await page.goto(`${dev.url}#/dev/callout/0`);
    await expectMonacoReady(page);
    await expectPngLoaded(page);

    for (const name of ['Web preview', 'PNG preview']) {
      const layout = await layoutOf(page, name);
      expect(layout.inset, name).toBeGreaterThan(0);
      expect(Math.abs(layout.topGap), name).toBeLessThan(1);
      expect(Math.abs(layout.bottomGap), name).toBeLessThan(1);
      expect(layout.leftGap, name).toBeGreaterThanOrEqual(-0.5);
      expect(layout.rightGap, name).toBeGreaterThanOrEqual(-0.5);
      expect(layout.scrollable, name).toBe(0);
    }
    const png = await layoutOf(page, 'PNG preview');
    expect(Math.abs(png.leftGap - png.rightGap)).toBeLessThan(1);
  });

  test('frames a PNG narrower than its card at the image width, before and after a resize', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    await page.goto(`${dev.url}#/dev/callout/0`);
    await expectMonacoReady(page);
    await expectPngLoaded(page);

    const widths = () =>
      page
        .getByRole('region', { name: 'PNG preview' })
        .getByRole('img', { name: 'PNG preview' })
        .evaluate((image) => ({
          image: image.getBoundingClientRect().width,
          framed:
            image.parentElement!.parentElement!.parentElement!.getBoundingClientRect()
              .width,
          card: image.closest('[data-test-subj="surfaceFrame"]')!.clientWidth,
        }));
    for (const viewport of [1600, 1300]) {
      await page.setViewportSize({ width: viewport, height: 1200 });
      await expect
        .poll(async () => {
          const { image, framed } = await widths();
          return Math.abs(framed - image);
        })
        .toBeLessThan(1);
      const { image, card } = await widths();
      expect(image).toBeLessThan(card);
    }
  });

  test('grows a card to hold a tall render whole, without scrolling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    await page.goto(`${dev.url}#/dev/callout/0`);
    await expectMonacoReady(page);
    const short = (await layoutOf(page, 'Web preview')).height;
    await repeatBody(page, 30);

    await expect
      .poll(async () => (await layoutOf(page, 'Web preview')).height)
      .toBeGreaterThan(short * 2);
    const layout = await layoutOf(page, 'Web preview');
    expect(Math.abs(layout.topGap)).toBeLessThan(1);
    expect(Math.abs(layout.bottomGap)).toBeLessThan(1);
    expect(layout.scrollable).toBe(0);
  });

  test('never overflows a fit card sideways while it resizes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    await page.goto(`${dev.url}#/dev/callout/0`);
    await expectMonacoReady(page);
    await page.evaluate(() => {
      const scrolled: string[] = [];
      (window as unknown as { scrolled: string[] }).scrolled = scrolled;
      const sample = () => {
        document
          .querySelectorAll('section[aria-label$="preview"] *')
          .forEach((element) => {
            const { overflowX } = getComputedStyle(element);
            if (
              /auto|scroll/.test(overflowX) &&
              element.scrollWidth > element.clientWidth
            ) {
              scrolled.push(`${element.scrollWidth}>${element.clientWidth}`);
            }
          });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });

    for (let width = 1600; width >= 1300; width -= 13) {
      await page.setViewportSize({ width, height: 1200 });
      await delay(40);
    }

    expect(
      await page.evaluate(
        () => (window as unknown as { scrolled: string[] }).scrolled
      )
    ).toEqual([]);
  });
});
