/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Page } from '@playwright/test';

import type { StaticServer } from './serve_static';
import { serveStatic } from './serve_static';
import {
  BASE,
  CUSTOM_CONFIG,
  EDIT_ROUTE,
  EDITED_TEXT,
  editFirstString,
  exerciseApp,
  expect,
  expectMonacoReady,
  expectPngLoaded,
  expectSlackStyled,
  navigateApp,
  reactPreview,
  test,
  watchProblems,
} from './studio_helpers';

test.describe('static build', () => {
  let site: StaticServer;

  test.beforeAll(async ({ builtSite }) => {
    site = await serveStatic(builtSite, BASE);
  });

  test.afterAll(async () => {
    await site.close();
  });

  test('serves the Studio from a sub-path with no failed requests', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    const pngRequests: string[] = [];
    page.on('response', (response) => {
      if (/\/png\/[0-9a-f]{64}\.png$/.test(response.url()) && response.ok()) {
        pngRequests.push(response.url());
      }
    });

    await page.goto(`${site.url}${EDIT_ROUTE}`);
    await expectMonacoReady(page);
    await expectSlackStyled(page);
    await expectPngLoaded(page);
    expect(
      pngRequests.length,
      'PNGs fetched from the manifest'
    ).toBeGreaterThan(0);

    const [lightPng] = pngRequests;
    await page.getByRole('button', { name: 'Dark' }).click();
    await expect.poll(() => pngRequests.length).toBeGreaterThan(1);
    expect(pngRequests.at(-1)).not.toBe(lightPng);
    await expectPngLoaded(page);

    const wasm = page.waitForResponse((response) =>
      response.url().endsWith('/assets/esbuild.wasm')
    );
    await editFirstString(page);
    expect((await wasm).ok()).toBe(true);
    await expect(reactPreview(page)).toContainText(EDITED_TEXT);
    await expect(
      page.getByText('PNG previews of edited compositions need').first()
    ).toBeVisible();

    expect(problems).toEqual([]);
  });

  test('shares a composition by link, and holds linked JSX until it is run', async ({
    page,
    browser,
  }) => {
    const problems = watchProblems(page);
    const composer = (on: Page) => {
      const workbench = on.getByRole('region', {
        name: 'Composition workbench',
      });
      return {
        preview: workbench.locator('[title="HTML preview"]'),
        valid: workbench.getByText('Valid', { exact: true }),
      };
    };
    await page.goto(`${site.url}${EDIT_ROUTE}`);
    await expectMonacoReady(page);
    await page
      .getByRole('button', { name: 'Open in the composition editor' })
      .click();
    await expect(page).toHaveURL(/#\/compose\?code=[\w-]+&lang=jsx$/);
    await expect(
      page.getByRole('button', { name: 'Composition', exact: true })
    ).toHaveAttribute('aria-current', 'page');
    await expect(composer(page).preview).toBeVisible();
    await expect(composer(page).valid).toBeVisible();
    const link = page.url();

    await page.reload();
    await expectMonacoReady(page);
    await expect(composer(page).preview).toBeVisible();
    expect(problems).toEqual([]);

    const fresh = await browser.newContext();
    const other = await fresh.newPage();
    const otherProblems = watchProblems(other);
    await other.goto(link);
    await expect(other.getByText('Run the JSX from this link?')).toBeVisible();
    await expect(composer(other).preview).toHaveCount(0);
    await other.getByRole('button', { name: 'Run this code' }).click();
    await expect(composer(other).preview).toBeVisible();
    expect(otherProblems).toEqual([]);
    await fresh.close();
  });

  test('opens apps from Home, the nav and page links', async ({ page }) => {
    const problems = watchProblems(page);
    await navigateApp(page, site.url);
    expect(problems).toEqual([]);
  });

  test('serves a deep-linked app, its chunks and CSS from the sub-path', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await exerciseApp(page, site.url);
    expect(problems).toEqual([]);
  });

  test('toggles real enhancements in the combined browser preview', async ({
    page,
  }) => {
    test.skip(CUSTOM_CONFIG, 'uses the slides pack copy enhancement');
    const problems = watchProblems(page);
    for (const primitive of ['slideHeading', 'slidePipeline', 'slideCommand']) {
      await page.goto(`${site.url}#/dev/${primitive}/0`);
      await expectMonacoReady(page);
      const panel = page.getByRole('region', {
        name: 'Web preview',
      });
      await expect(panel).toBeVisible();
      const toggle = panel.getByRole('button', { name: 'Enhancements (0/0)' });
      if (primitive === 'slideHeading') {
        await expect(toggle).toBeDisabled();
      } else {
        const name =
          primitive === 'slidePipeline' ? 'Slide builds' : 'Copy command';
        await panel.getByRole('button', { name: 'Enhancements (0/1)' }).click();
        const applicable = page.getByRole('checkbox', { name });
        await applicable.check();
        if (primitive === 'slideCommand') {
          await expect(panel.locator('[data-slide-copy]')).toHaveCount(1);
        }
        await applicable.uncheck();
        await panel.getByRole('button', { name: 'Enhancements (0/1)' }).click();
      }
      await expect(
        page.getByRole('region', { name: 'Primitive prop reference' })
      ).toHaveCount(0);
      await page.getByRole('button', { name: 'Props', exact: true }).click();
      const reference = page.getByRole('region', {
        name: 'Primitive prop reference',
      });
      await expect(reference.getByRole('table')).not.toHaveCount(0);
      await expect(
        reference.getByRole('columnheader', { name: 'Description' })
      ).toHaveCount(1);
      const referenceBounds = (await reference.boundingBox())!;
      const editorBounds = (await page
        .locator('.euiResizablePanel')
        .first()
        .boundingBox())!;
      const previewBounds = (await page
        .locator('.euiResizablePanel')
        .nth(1)
        .boundingBox())!;
      expect(referenceBounds.width).toBeGreaterThan(editorBounds.width);
      expect(referenceBounds.width).toBeGreaterThan(previewBounds.width);
      const resizer = page.getByRole('button', {
        name: 'Press the left or right arrow keys to adjust panels size',
      });
      await resizer.focus();
      await page.keyboard.press('ArrowRight');
      expect(
        Math.abs((await reference.boundingBox())!.width - referenceBounds.width)
      ).toBeLessThan(2);
      if (primitive === 'slidePipeline') {
        const descriptionCell = reference.getByRole('cell').filter({
          hasText: 'What goes in, as a short code-style chip',
        });
        expect((await descriptionCell.boundingBox())!.width).toBeGreaterThan(
          160
        );
      }
      await expect(page.getByRole('button', { name: '+ Prop' })).toHaveCount(0);
      if (primitive === 'slidePipeline') {
        await reference
          .getByRole('tab', { name: 'SlidePipeline.Step', exact: true })
          .click();
        await expect(
          reference.getByRole('tabpanel', {
            name: 'SlidePipeline.Step',
            exact: true,
          })
        ).toContainText('title');
      }
      const slack = page.locator('#slack_blocks_to_jsx');
      await expect(slack).toBeAttached();
      const slackBackground = await slack.evaluate((element) => {
        const wrapper = element.parentElement!;
        const theme = element.getAttribute('data-theme');
        return {
          actual: getComputedStyle(wrapper).backgroundColor,
          expected: theme === 'dark' ? 'rgb(26, 29, 33)' : 'rgb(255, 255, 255)',
        };
      });
      expect(slackBackground.actual).toBe(slackBackground.expected);
      await expect(panel.locator('[data-slide-copy]')).toHaveCount(0);
      await expect(panel.locator('iframe')).toHaveCount(0);
      await expect(
        panel.getByRole('combobox', { name: 'Visual preview surface' })
      ).toHaveCount(0);
      await expect(panel.getByTitle('HTML preview')).toBeAttached();
    }
    await page.goto(`${site.url}#/dev/slideQuadrant/0`);
    await expectMonacoReady(page);
    await page.getByRole('button', { name: 'Props', exact: true }).click();
    const nestedReference = page.getByRole('region', {
      name: 'Primitive prop reference',
    });
    await expect(
      nestedReference.getByRole('tab', {
        name: 'SlideQuadrant.Cell',
        exact: true,
      })
    ).toHaveCount(1);
    await expect(
      nestedReference.getByRole('tab', {
        name: 'SlideQuadrant.Item',
        exact: true,
      })
    ).toHaveCount(1);
    await expect(
      nestedReference.getByRole('tab', {
        name: 'SlideQuadrant.Cell.Item',
        exact: true,
      })
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Props', exact: true }).click();
    await expect(nestedReference).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('opens the Gallery from the keyboard when a header search matches nothing', async ({
    page,
  }) => {
    await page.goto(`${site.url}${EDIT_ROUTE.replace('#/dev/', '#/docs/')}`);
    const search = page.locator('header').getByLabel('Search primitives');
    await search.fill('zzzqq');
    const gallery = page.getByRole('option', { name: /Browse all \d+/ });
    await expect(gallery).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Gallery' })
    ).toBeVisible();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });

  test('names the page in the tab title', async ({ page }) => {
    await page.goto(`${site.url}${EDIT_ROUTE}`);
    await expect(page).toHaveTitle(/^.+ · Workbench · .+$/);
  });

  test('moves focus to the next page after the skip link was used', async ({
    page,
  }) => {
    const docsRoute = EDIT_ROUTE.replace('#/dev/', '#/docs/');
    await page.goto(`${site.url}${docsRoute}`);
    const main = page.locator('main').first();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(main).toBeFocused();
    // Leaving `main` is when the skip link drops the tabindex it added.
    await page.keyboard.press('Tab');
    await expect(main).not.toBeFocused();

    await page
      .getByRole('group', { name: 'Studio mode' })
      .getByRole('button', { name: 'Workbench' })
      .click();
    await expect(page).toHaveURL(new RegExp(`${EDIT_ROUTE}$`));
    await expect(main).toBeFocused();
  });

  test('opens the header search from the keyboard shortcut when it is a button', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 700, height: 800 });
    await page.goto(`${site.url}${EDIT_ROUTE.replace('#/dev/', '#/docs/')}`);
    await expect(
      page.locator('header').getByRole('button', { name: 'Search primitives' })
    ).toBeVisible();
    await page.keyboard.press('Control+K');
    await expect(page.getByPlaceholder('Search all primitives')).toBeFocused();
  });

  test('skips to the page from the keyboard without changing the route', async ({
    page,
  }) => {
    await page.goto(`${site.url}${EDIT_ROUTE}`);
    await expectMonacoReady(page);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('main').first()).toBeFocused();
    expect(new URL(page.url()).hash).toBe(EDIT_ROUTE);
  });

  test('scrolls only the content when jumping within a Reference page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1013, height: 600 });
    await page.goto(`${site.url}#/docs/titleSlide/0`);
    const header = page.locator('header').first();
    const main = page.locator('main').first();
    await page
      .getByRole('navigation', { name: 'On this page' })
      .getByRole('button', { name: 'Props', exact: true })
      .click();

    await expect
      .poll(() => main.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        header.evaluate((element) => element.getBoundingClientRect().top)
      )
      .toBe(0);
    expect(
      await main.evaluate((element) => {
        let shell = element.parentElement;
        while (shell && shell.scrollHeight <= shell.clientHeight) {
          shell = shell.parentElement;
        }
        return shell === document.documentElement || shell === null;
      })
    ).toBe(true);
  });
});
