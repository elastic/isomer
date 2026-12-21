/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StaticServer } from './serve_static';
import { serveStatic } from './serve_static';
import {
  APP_ID,
  APP_TITLE,
  BASE,
  expect,
  expectMonacoReady,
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

  test('opens the gallery, the Workbench and the composer from Home, and returns from #/home and the mark', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await page.goto(site.url);
    const home = page.getByTestId('home');
    await expect(
      home.getByRole('heading', {
        level: 1,
        name: 'What are we rendering today?',
      })
    ).toBeVisible();

    await home.getByRole('link', { name: 'Browse primitives' }).click();
    await expect(page).toHaveURL(/#\/docs\/gallery$/);
    await expect(home).toBeHidden();

    await page.goto(`${site.url}#/home`);
    await home.getByRole('link', { name: 'Open the Workbench' }).click();
    await expect(page).toHaveURL(/#\/dev\/[^/]+\/0$/);
    await expectMonacoReady(page);

    await page.getByRole('link', { name: / home$/ }).click();
    await expect(page).toHaveURL(/#\/home$/);
    await home.getByRole('link', { name: 'Compose' }).click();
    await expect(page).toHaveURL(/#\/compose/);
    await expect(home).toBeHidden();
    expect(problems).toEqual([]);
  });

  test('searches primitives from the hero on Home, which has no header', async ({
    page,
  }) => {
    await page.goto(`${site.url}#/home`);
    const home = page.getByTestId('home');
    const search = page.getByLabel('Search primitives');
    await expect(search).toHaveCount(1);
    await expect(home.getByLabel('Search primitives')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Studio mode' })).toHaveCount(
      0
    );
    await expect(page.getByRole('link', { name: / home$/ })).toHaveCount(0);

    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('Control+K');
    await expect(search).toBeFocused();

    const { label, type } = await home
      .getByTestId('featured-primitive')
      .first()
      .evaluate((card) => ({
        label: card.querySelector('h3')!.textContent.trim(),
        type: card
          .querySelector('a[href^="#/docs/"]')!
          .getAttribute('href')!
          .split('/')[2]!,
      }));
    await search.fill(type);
    await page.getByRole('option').filter({ hasText: label }).first().click();
    // The header search opens a primitive in the mode last used, and so does Home's.
    await expect(page).toHaveURL(new RegExp(`#/(docs|dev)/${type}/0$`));
    await expect(home).toBeHidden();
    await expect(
      page.locator('header').getByLabel('Search primitives')
    ).toBeVisible();
  });

  test("links each featured card to its primitive's Reference and Workbench", async ({
    page,
  }) => {
    // Without a configured `featured`, each visit to Home draws again, so each check reads a fresh card.
    const firstCard = async () => {
      await page.goto(`${site.url}#/home`);
      const card = page.getByTestId('featured-primitive').first();
      const label = (await card.getByRole('heading').innerText()).trim();
      const href = await card
        .getByRole('link', { name: 'Reference' })
        .getAttribute('href');
      expect(href).toMatch(/^#\/docs\/[^/]+\/0$/);
      return { card, label, type: href!.split('/')[2]! };
    };

    const reference = await firstCard();
    await reference.card.getByRole('link', { name: 'Reference' }).click();
    await expect(page).toHaveURL(new RegExp(`#/docs/${reference.type}/0$`));
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: reference.label,
        exact: true,
      })
    ).toBeVisible();

    const workbench = await firstCard();
    await workbench.card.getByRole('link', { name: 'Workbench' }).click();
    await expect(page).toHaveURL(new RegExp(`#/dev/${workbench.type}/0$`));
    await expectMonacoReady(page);
  });

  test('shows a tile for each surface the runtime renders', async ({
    page,
  }) => {
    await page.goto(`${site.url}#/home`);
    const home = page.getByTestId('home');
    const tiles = home
      .getByRole('region', { name: 'Author once, render anywhere' })
      .getByTestId('home-surface');
    const labels = await tiles.getByRole('heading').allInnerTexts();
    expect(labels).toEqual(
      expect.arrayContaining(['React', 'HTML', 'Slack', 'Markdown', 'Text'])
    );
    expect(new Set(labels).size).toBe(labels.length);
  });

  test('summarizes the packs, apps and views the config loaded', async ({
    page,
  }) => {
    await page.goto(`${site.url}#/home`);
    const home = page.getByTestId('home');
    await expect(
      home.getByRole('region', { name: 'Primitive packs' }).locator('dt')
    ).not.toHaveCount(0);
    await expect(
      home
        .getByRole('region', { name: 'Apps' })
        .getByRole('link', { name: APP_TITLE })
    ).toHaveAttribute('href', `#/app/${APP_ID}/`);
    const views = home.getByRole('region', { name: 'Views' });
    await expect(
      views.getByText('No views registered').or(views.locator('dt').first())
    ).toBeVisible();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`follows the ${colorScheme} color mode on Home`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto(`${site.url}#/home`);
      const lightness = (color: string) => {
        const [r, g, b] = color.match(/\d+/g)!.map(Number);
        return (r! + g! + b!) / 3;
      };
      const panel = page.getByRole('main');
      await expect(panel.getByTestId('home')).toBeVisible();
      const background = lightness(
        await panel.evaluate(
          (element) => getComputedStyle(element).backgroundColor
        )
      );
      const heading = lightness(
        await panel
          .getByRole('heading', { level: 1 })
          .evaluate((element) => getComputedStyle(element).color)
      );
      expect(background > 128).toBe(colorScheme === 'light');
      expect(Math.abs(background - heading)).toBeGreaterThan(128);

      const hero = await panel
        .getByRole('heading', { level: 1 })
        .evaluate((element) => {
          const section = element.closest('section')!;
          const style = getComputedStyle(section);
          return {
            color: style.backgroundColor,
            glows: style.backgroundImage.split('radial-gradient').length - 1,
            width: section.getBoundingClientRect().width,
            page: section.closest('main')!.clientWidth,
            divider: style.borderBottomWidth,
          };
        });
      expect(lightness(hero.color) > 128).toBe(colorScheme === 'light');
      expect(hero.glows).toBe(3);
      // The hairline spans Home's scrolling page, under the full-width background.
      expect(hero.width).toBe(hero.page);
      expect(hero.divider).not.toBe('0px');
    });
  }
});
