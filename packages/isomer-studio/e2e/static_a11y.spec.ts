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
  EDIT_ROUTE,
  expect,
  expectMonacoReady,
  test,
} from './studio_helpers';

test.describe('static build', () => {
  let site: StaticServer;

  test.beforeAll(async ({ builtSite }) => {
    site = await serveStatic(builtSite, BASE);
  });

  test.afterAll(async () => {
    await site.close();
  });

  test('keeps a long search that matches nothing inside a phone screen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${site.url}#/home`);
    await page.getByLabel('Search primitives').fill('x'.repeat(200));
    const option = page.getByRole('option', { name: /Browse all \d+/ });
    await expect(option).toBeVisible();
    for (const element of [option, page.getByRole('listbox')]) {
      const { x, width } = (await element.boundingBox())!;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(390);
      expect(
        await element.evaluate(
          ({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth
        )
      ).toBe(true);
    }
  });

  test('gives the nav filter placeholder 4.5:1 contrast', async ({ page }) => {
    await page.goto(`${site.url}${EDIT_ROUTE.replace('#/dev/', '#/docs/')}`);
    const ratio = await page
      .getByRole('navigation', { name: 'Primitives' })
      .getByLabel('Filter primitives')
      .evaluate((input) => {
        const rgb = (color: string) =>
          (color.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
        const luminance = ([r = 0, g = 0, b = 0]: number[]) => {
          const [lr, lg, lb] = [r, g, b].map((channel) => {
            const c = channel / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
        };
        let background: Element | null = input;
        let fill = rgb(getComputedStyle(input).backgroundColor);
        while (background && (fill[3] ?? 1) === 0) {
          background = background.parentElement;
          fill = background
            ? rgb(getComputedStyle(background).backgroundColor)
            : [255, 255, 255];
        }
        const text = luminance(
          rgb(getComputedStyle(input, '::placeholder').color)
        );
        const back = luminance(fill);
        return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
      });
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  test('opens a readable header search from a button on a 320px touch screen', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 320, height: 640 },
      hasTouch: true,
    });
    try {
      const page = await context.newPage();
      await page.goto(`${site.url}${EDIT_ROUTE.replace('#/dev/', '#/docs/')}`);
      await page
        .locator('header')
        .getByRole('button', { name: 'Search primitives' })
        .click();
      const field = page.getByPlaceholder('Search all primitives');
      await expect(field).toBeVisible();
      const fits = await field.evaluate((input) => {
        if (!(input instanceof HTMLInputElement)) {
          return false;
        }
        const style = getComputedStyle(input);
        const context2d = document.createElement('canvas').getContext('2d')!;
        context2d.font = style.font;
        const room =
          input.clientWidth -
          parseFloat(style.paddingInlineStart) -
          parseFloat(style.paddingInlineEnd);
        return context2d.measureText(input.placeholder).width <= room;
      });
      expect(fits).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('keeps previews out of the page outline on the Workbench and Reference', async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page);
    // Chromium's own tree, which honors `aria-level` and reaches into shadow roots and frames.
    const outline = async () => {
      const {
        frameTree: { frame, childFrames = [] },
      } = await cdp.send('Page.getFrameTree');
      const nodes = (
        await Promise.all(
          [frame, ...childFrames.map(({ frame: child }) => child)].map(
            async ({ id }) =>
              (await cdp.send('Accessibility.getFullAXTree', { frameId: id }))
                .nodes
          )
        )
      ).flat();
      const level = ({ properties = [] }: (typeof nodes)[number]) =>
        properties.find(({ name }) => name === 'level')?.value.value as unknown;
      return {
        main: nodes.filter(({ role }) => role?.value === 'main').length,
        topHeadings: nodes.filter(
          (node) => node.role?.value === 'heading' && level(node) === 1
        ).length,
      };
    };
    for (const route of [EDIT_ROUTE, EDIT_ROUTE.replace('#/dev/', '#/docs/')]) {
      await page.goto(`${site.url}${route}`);
      // The shell alone has one of each, so wait until every preview has rendered.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const hosts = [...document.querySelectorAll('main *')].filter(
              (element) => element.shadowRoot
            );
            const frames = [...document.querySelectorAll('main iframe')].map(
              (frame) => (frame as HTMLIFrameElement).contentDocument?.body
            );
            return (
              hosts.length + frames.length > 0 &&
              hosts.every((host) => host.shadowRoot!.childElementCount > 0) &&
              frames.every((body) => (body?.childElementCount ?? 0) > 0)
            );
          })
        )
        .toBe(true);
      await expect.poll(outline).toEqual({ main: 1, topHeadings: 1 });
      // A focusable `main` ignores `role="presentation"`, so it needs a role that still applies.
      await page.evaluate(() => {
        const host = [...document.querySelectorAll('main *')].find(
          (element) => element.shadowRoot
        );
        host?.shadowRoot!.append(
          Object.assign(document.createElement('main'), {
            tabIndex: -1,
            innerHTML: '<h1>Added later</h1>',
          })
        );
      });
      await expect.poll(outline).toEqual({ main: 1, topHeadings: 1 });
    }
  });

  test('opens and closes the navigation without motion when reduced motion is asked for', async ({
    page,
  }) => {
    const duration = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => getComputedStyle(element).transitionDuration);
    // The nav's column animates on a wide screen; the nav itself animates over the content below 1120px.
    for (const [width, animated] of [
      [1440, '#isomer-studio-main >> xpath=..'],
      [900, 'nav[aria-label="Primitives"]'],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto(`${site.url}${EDIT_ROUTE.replace('#/dev/', '#/docs/')}`);
      await expect(page.locator(animated).first()).toBeVisible();
      await expect.poll(() => duration(animated)).not.toBe('0s');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect.poll(() => duration(animated)).toBe('0s');
    }
  });

  test('opens the phone navigation as a modal drawer over the Workbench', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${site.url}${EDIT_ROUTE}`);
    await expectMonacoReady(page);
    const menu = page.getByRole('button', { name: 'Primitive navigation' });
    const nav = page.getByRole('navigation', { name: 'Primitives' });

    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(nav).toBeFocused();
    // The page behind the drawer is hidden from assistive technology, apart from its live regions.
    const exposedControls = () =>
      page
        .getByRole('button')
        .or(page.getByRole('link'))
        .or(page.getByRole('textbox'))
        .evaluateAll(
          (controls) =>
            controls.filter(
              (control) =>
                !control.closest('nav[aria-label="Primitives"]') &&
                control.getAttribute('aria-label') !== 'Primitive navigation'
            ).length
        );
    await expect.poll(exposedControls).toBe(0);
    for (let tab = 0; tab < 40; tab += 1) {
      await page.keyboard.press('Tab');
      expect(
        await page.evaluate(
          () =>
            document.activeElement?.closest(
              'nav[aria-label="Primitives"], [aria-label="Primitive navigation"]'
            ) != null
        )
      ).toBe(true);
    }
    // A focused entry's tooltip takes the first Escape.
    await nav.focus();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();

    await menu.click();
    const handle = (await page
      .locator('.euiResizableButton')
      .first()
      .boundingBox())!;
    const onHandle = await page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest('nav[aria-label="Primitives"]') != null,
      { x: 40, y: handle.y + handle.height / 2 }
    );
    expect(onHandle).toBe(true);
    // The backdrop takes no focus, so the menu button gets it back.
    await page.mouse.click(380, 600);
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();

    await menu.click();
    await nav.getByRole('button', { name: 'Composition' }).click();
    await expect(nav).toBeHidden();
    await expect(page.locator('main').first()).toBeFocused();

    await menu.click();
    await nav
      .getByRole('button', { name: 'Collapse primitive navigation' })
      .click();
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();

    // Escape while the backdrop is still pressed closes it, and the release does not reopen it.
    await menu.click();
    await page.mouse.move(380, 600);
    await page.mouse.down();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await page.mouse.up();
    await page.waitForTimeout(100);
    await expect(nav).toBeHidden();

    // The page takes no pointer events while the drawer is open, so a click on a header control only dismisses it.
    await menu.click();
    const colorMode = page.locator('header button[aria-label^="Color mode: "]');
    const label = await colorMode.getAttribute('aria-label');
    const { x, y, width, height } = (await colorMode.boundingBox())!;
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();
    await expect(colorMode).toHaveAttribute('aria-label', label!);

    const before = page.url();
    await menu.click();
    await nav.getByRole('button', { name: 'Gallery', exact: true }).click();
    await expect(nav).toBeHidden();
    await expect(page).not.toHaveURL(before);
    await expect(page.locator('main').first()).toBeFocused();
    await menu.click();
    await expect(nav).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(before);
    await expect(nav).toBeHidden();
    await expect(page.locator('main').first()).toBeFocused();
  });

  test('fits the header on a 320px touch screen', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 320, height: 640 },
      hasTouch: true,
    });
    try {
      const page = await context.newPage();
      await page.goto(`${site.url}#/docs/slidePipeline/0`);
      const header = page.locator('header').first();
      await expect(
        header.getByRole('button', { name: 'Primitive navigation' })
      ).toBeVisible();
      const controls = await header.evaluate((element) =>
        [...element.querySelectorAll('a, button, input')]
          .map((control) => {
            const { left, right, width } = control.getBoundingClientRect();
            return { label: control.ariaLabel, left, right, width };
          })
          .filter(({ width }) => width > 0)
          .sort((a, b) => a.left - b.left)
      );
      for (const [index, { left, right }] of controls.entries()) {
        expect(left).toBeGreaterThanOrEqual(0);
        expect(right).toBeLessThanOrEqual(320);
        if (index > 0) {
          expect(left).toBeGreaterThanOrEqual(controls[index - 1]!.right - 1);
        }
      }
    } finally {
      await context.close();
    }
  });
});
