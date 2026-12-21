/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StaticServer } from './serve_static';
import { serveStatic } from './serve_static';
import {
  BASE,
  CUSTOM_CONFIG,
  expect,
  test,
  watchProblems,
} from './studio_helpers';

test.describe('decks', () => {
  test.skip(CUSTOM_CONFIG, 'needs the repository slides pack');

  let site: StaticServer;

  test.beforeAll(async ({ builtSite }) => {
    site = await serveStatic(builtSite, BASE);
  });

  test.afterAll(async () => {
    await site.close();
  });

  test('draws a focus ring around a deck tile', async ({ page }) => {
    await page.goto(`${site.url}#/dev`);
    await page.getByRole('button', { name: 'Decks', exact: true }).click();
    const tile = page
      .locator('main')
      .getByRole('button', { name: 'Isomer: one composition, every surface' })
      .first();
    await expect(tile).toBeVisible();
    await page.keyboard.press('Shift');
    await tile.focus();
    const ring = await tile.evaluate((element) => ({
      position: getComputedStyle(element).position,
      outline: getComputedStyle(element, '::after').outlineStyle,
    }));
    expect(ring).toEqual({ position: 'relative', outline: 'solid' });
  });

  test('opens a deck from the nav, steps through builds and slides, and keeps the place', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    const deck = '#/app/decks/isomer-every-surface';
    const counter = page.getByText(/^\d+ of \d+$/);
    const build = page.getByText(/^Build \d+ of \d+$/);
    const next = page.getByRole('button', { name: 'Next', exact: true });
    /** Build parts `showSlideBuild` hides in the stage's shadow root. */
    const hidden = () =>
      page
        .locator('main')
        .first()
        .evaluate((main) =>
          Array.from(main.querySelectorAll('*')).reduce(
            (total, element) =>
              total +
              (element.shadowRoot?.querySelectorAll('[data-slide-build-hidden]')
                .length ?? 0),
            0
          )
        );

    await page.goto(`${site.url}#/dev`);
    await page.getByRole('button', { name: 'Decks', exact: true }).click();
    await page
      .locator('main')
      .getByRole('button', {
        name: 'Isomer: one composition, every surface',
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(new RegExp(`${deck}$`));
    await expect(
      page.getByRole('button', { name: /^Slide \d+: / })
    ).toHaveCount(33);

    await page.goto(`${site.url}${deck}/6/0`);
    await expect(counter).toHaveText('6 of 33');
    await expect(build).toHaveText('Build 0 of 3');
    await expect.poll(hidden).toBeGreaterThan(0);
    const unbuilt = await hidden();

    await page.keyboard.press('ArrowRight');
    await expect(build).toHaveText('Build 1 of 3');
    await expect(page).toHaveURL(new RegExp(`${deck}/6/1$`));
    await expect.poll(hidden).toBeLessThan(unbuilt);

    await next.click();
    await next.click();
    await expect(build).toHaveText('Build 3 of 3');
    await expect.poll(hidden).toBe(0);
    await next.click();
    await expect(counter).toHaveText('7 of 33');

    await page.reload();
    await expect(counter).toHaveText('7 of 33');
    await page.keyboard.press('ArrowLeft');
    await expect(counter).toHaveText('6 of 33');
    await expect(build).toHaveText('Build 3 of 3');
    await page.keyboard.press('Home');
    await expect(counter).toHaveText('1 of 33');

    await page.goto(`${site.url}${deck}/99/0`);
    await expect(counter).toHaveText('1 of 33');

    expect(problems).toEqual([]);
  });

  test('follows a section slide link, keeps thumbnails out of the tab order, and presents full screen', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    const deck = '#/app/decks/isomer-every-surface';
    const counter = page.getByText(/^\d+ of \d+$/);
    const build = page.getByText(/^Build \d+ of \d+$/);

    await page.goto(`${site.url}${deck}`);
    const thumbnailLink = page.locator('main ol a[href="?slide=3"]');
    await expect(thumbnailLink).toHaveCount(1);
    expect(
      await thumbnailLink.evaluate((link: HTMLAnchorElement) => {
        link.focus();
        return (link.getRootNode() as ShadowRoot).activeElement === link;
      })
    ).toBe(false);

    await page.goto(`${site.url}${deck}/3/0`);
    await page.locator('main a[href="?slide=3"]').click();
    await expect(page).toHaveURL(new RegExp(`${deck}/4/0$`));
    await expect(counter).toHaveText('4 of 33');

    // Wider than the slide's 1920px, which `zoom="fit"` alone would never scale up to.
    await page.setViewportSize({ width: 2400, height: 1350 });
    await page.goto(`${site.url}${deck}/6/0`);
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement !== null))
      .toBe(true);
    await page.keyboard.press('ArrowRight');
    await expect(build).toHaveText('Build 1 of 3');
    expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(
      true
    );

    const { innerWidth, innerHeight } = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    const slideWidth = () =>
      page.evaluate(() => {
        const slide = Array.from(
          document.fullscreenElement?.querySelectorAll('*') ?? []
        )
          .map(({ shadowRoot }) => shadowRoot?.querySelector('.isomerDeckRoot'))
          .find(Boolean);
        return slide?.getBoundingClientRect().width ?? 0;
      });
    await expect
      .poll(slideWidth)
      .toBeCloseTo(Math.min(innerWidth, (innerHeight * 16) / 9), 0);

    await page.evaluate(() => document.exitFullscreen());
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement))
      .toBeNull();

    expect(problems).toEqual([]);
  });

  test('advances on a click, shows a slide on each surface, and hides the PDF action without dev', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    const deck = '#/app/decks/isomer-every-surface';
    const counter = page.getByText(/^\d+ of \d+$/);
    const build = page.getByText(/^Build \d+ of \d+$/);
    const output = page.getByRole('group', { name: 'Output' });

    await page.goto(`${site.url}${deck}/6/0`);
    await expect(build).toHaveText('Build 0 of 3');
    await page.locator('[data-test-subj="deckStage"]').click();
    await expect(build).toHaveText('Build 1 of 3');
    await page.keyboard.press('Space');
    await expect(build).toHaveText('Build 2 of 3');
    await page.keyboard.press('PageUp');
    await expect(build).toHaveText('Build 1 of 3');

    await output.getByRole('button', { name: 'Markdown', exact: true }).click();
    await expect(build).toHaveCount(0);
    await expect(page.locator('[data-test-subj="deckOutput"]')).toContainText(
      'The problem'
    );
    await page.keyboard.press('ArrowRight');
    await expect(counter).toHaveText('7 of 33');
    await expect(page).toHaveURL(new RegExp(`${deck}/7/0$`));
    await expect(
      output.getByRole('button', { name: 'Slack', exact: true })
    ).toBeVisible();

    await output.getByRole('button', { name: 'HTML', exact: true }).click();
    await page.locator('[data-test-subj="deckOutput"] .isomer').click();
    await page.keyboard.press('ArrowRight');
    await expect(counter).toHaveText('8 of 33');

    await page.setViewportSize({ width: 1000, height: 700 });
    await output.getByRole('button', { name: 'Slide', exact: true }).click();
    const stageWidth = await page
      .locator('[data-test-subj="deckStage"]')
      .evaluate((stage) => stage.getBoundingClientRect().width);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const slide = Array.from(document.querySelectorAll('main *'))
            .map(({ shadowRoot }) =>
              shadowRoot?.querySelector('.isomerDeckRoot')
            )
            .find(Boolean);
          return slide?.getBoundingClientRect().width ?? Infinity;
        })
      )
      .toBeLessThanOrEqual(stageWidth + 1);

    await expect(
      page.getByRole('button', { name: 'Download PDF', exact: true })
    ).toHaveCount(0);

    expect(problems).toEqual([]);
  });
});
