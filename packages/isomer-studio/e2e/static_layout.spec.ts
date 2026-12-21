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
  EDIT_ROUTE,
  editor,
  expect,
  expectMonacoReady,
  expectPngLoaded,
  layoutOf,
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

  test('fits a slide inside its padded card without scrolling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    await page.goto(`${site.url}${EDIT_ROUTE}`);
    await expectMonacoReady(page);
    await expectPngLoaded(page);

    for (const name of ['Web preview', 'PNG preview']) {
      const layout = await layoutOf(page, name);
      expect(layout.inset, name).toBeGreaterThan(0);
      expect(layout.topGap, name).toBeGreaterThanOrEqual(-0.5);
      expect(layout.bottomGap, name).toBeGreaterThanOrEqual(-0.5);
      expect(layout.scrollable, name).toBe(0);
    }
  });

  test('stacks the Dev editor above all previews when the window is narrow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 1000 });
    await page.goto(`${site.url}${EDIT_ROUTE}`);
    await expectMonacoReady(page);

    const panels = page.locator('.euiResizablePanel');
    const editor = panels.nth(0);
    const preview = panels.nth(1);
    await expect
      .poll(() =>
        page
          .locator('.euiResizableContainer')
          .evaluate((element) => getComputedStyle(element).flexDirection)
      )
      .toBe('column');

    const narrowBounds = await Promise.all([
      editor.boundingBox(),
      preview.boundingBox(),
    ]);
    const editorContentBounds = await editor
      .getByRole('region', { name: 'Source editor' })
      .boundingBox();
    expect(narrowBounds[0]).not.toBeNull();
    expect(narrowBounds[1]).not.toBeNull();
    expect(editorContentBounds).not.toBeNull();
    expect(editorContentBounds!.width).toBeGreaterThanOrEqual(
      narrowBounds[0]!.width - 2
    );
    expect(narrowBounds[1]!.y).toBeGreaterThan(narrowBounds[0]!.y);
    for (const surface of ['Web', 'Slack', 'Markdown', 'Text', 'PNG']) {
      await expect(
        preview.getByRole('heading', { level: 2, name: surface })
      ).toBeAttached();
    }
    await expect(
      preview.getByRole('combobox', { name: 'Visual preview surface' })
    ).toHaveCount(0);
    await expect(preview.getByTitle('HTML preview')).toBeAttached();
    await expect(editor.locator('[data-keybinding-context]')).toHaveCSS(
      'border-bottom-width',
      '0px'
    );
    for (const mode of ['Light', 'Dark']) {
      await page.getByRole('button', { name: mode, exact: true }).click();
      const backgrounds = await preview
        .getByRole('region', { name: 'Web preview', exact: true })
        .evaluate((card) => ({
          header: getComputedStyle(card.firstElementChild!).backgroundColor,
          board: getComputedStyle(
            card.closest('[aria-label="Outputs"]')!.lastElementChild!
          ).backgroundColor,
        }));
      expect(backgrounds.header).not.toBe('rgba(0, 0, 0, 0)');
      expect(backgrounds.header).not.toBe(backgrounds.board);
    }
    const visualGroup = preview.getByRole('region', {
      name: 'Visual output previews',
    });
    const visualGrid = visualGroup.getByRole('region', {
      name: 'Visual preview grid',
    });
    const otherGroup = preview.getByRole('region', {
      name: 'Other output previews',
    });
    await expect
      .poll(() =>
        visualGrid.evaluate((element) => ({
          columns: getComputedStyle(element).gridTemplateColumns,
          overflows: element.scrollWidth > element.clientWidth,
        }))
      )
      .toMatchObject({ overflows: false });
    const [visualBounds, otherBounds] = await Promise.all([
      visualGroup.boundingBox(),
      otherGroup.boundingBox(),
    ]);
    expect(visualBounds).not.toBeNull();
    expect(otherBounds).not.toBeNull();
    expect(otherBounds!.y).toBeGreaterThan(visualBounds!.y);

    await page.setViewportSize({ width: 1400, height: 1000 });
    await expect
      .poll(() =>
        page
          .locator('.euiResizableContainer')
          .evaluate((element) => getComputedStyle(element).flexDirection)
      )
      .toBe('row');
    const wideBounds = await Promise.all([
      editor.boundingBox(),
      preview.boundingBox(),
    ]);
    expect(wideBounds[0]!.y).toBe(wideBounds[1]!.y);
    expect(wideBounds[1]!.x).toBeGreaterThan(wideBounds[0]!.x);
    await expect
      .poll(async () => {
        const [left, right] = await Promise.all([
          editor.boundingBox(),
          preview.boundingBox(),
        ]);
        return Math.abs(right!.x - (left!.x + left!.width));
      })
      .toBeLessThanOrEqual(1);
    const toolbarBottoms = await Promise.all(
      ['Source editor', 'Outputs'].map((name) =>
        page
          .getByRole('region', { name, exact: true })
          .evaluate(
            (element) =>
              element.firstElementChild!.getBoundingClientRect().bottom
          )
      )
    );
    expect(
      Math.abs(toolbarBottoms[0]! - toolbarBottoms[1]!)
    ).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 2200, height: 700 });
    for (const group of [visualGroup, otherGroup]) {
      const cards = group.locator('section[aria-label$=" preview"]');
      const bounds = await cards.evaluateAll((elements) =>
        elements.map((element) => {
          const { x, y, bottom } = element.getBoundingClientRect();
          return { x, y, bottom };
        })
      );
      for (let index = 1; index < bounds.length; index++) {
        expect(bounds[index]!.x).toBe(bounds[0]!.x);
        expect(bounds[index]!.y).toBeGreaterThan(bounds[index - 1]!.bottom);
      }
    }
    const nav = page.getByRole('navigation', { name: 'Primitives' });
    await nav
      .getByRole('button', { name: 'Collapse primitive navigation' })
      .click();
    await expect
      .poll(() =>
        nav.evaluate((element) => element.getBoundingClientRect().width)
      )
      .toBe(72);
    const railButtons = nav.getByRole('button');
    const railBounds = await railButtons.evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, width, height } = button.getBoundingClientRect();
        return { center: x + width / 2, width, height };
      })
    );
    for (const bounds of railBounds) {
      expect(bounds.width).toBe(32);
      expect(bounds.height).toBe(32);
      expect(
        Math.abs(bounds.center - railBounds[0]!.center)
      ).toBeLessThanOrEqual(1);
    }
    await railButtons.last().scrollIntoViewIfNeeded();
    await expect(railButtons.first()).toBeInViewport();
    await expect(railButtons.last()).toBeInViewport();
  });

  test('settles the Gallery layout once previews mount', async ({ page }) => {
    await page.addInitScript(() => {
      const shifts = { total: 0 };
      const add = (entries: PerformanceEntryList) => {
        for (const entry of entries) {
          const shift = entry as PerformanceEntry & {
            value: number;
            hadRecentInput: boolean;
          };
          if (!shift.hadRecentInput) {
            shifts.total += shift.value;
          }
        }
      };
      const observer = new PerformanceObserver((list) =>
        add(list.getEntries())
      );
      observer.observe({ type: 'layout-shift', buffered: true });
      Object.assign(window, {
        shiftTotal: () => {
          add(observer.takeRecords());
          return shifts.total;
        },
      });
    });
    await page.goto(`${site.url}#/docs/gallery`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Gallery' })
    ).toBeVisible();
    // Past the first row a tile's preview is deferred, so the budget covers one that mounted late.
    const tiles = page.locator('[inert]');
    await expect(tiles.first()).toBeAttached();
    const deferred = Math.min(3, (await tiles.count()) - 1);
    await expect
      .poll(() =>
        tiles
          .nth(deferred)
          .evaluate((tile) => {
            const host = [...tile.querySelectorAll('*')].find(
              (element) =>
                element.shadowRoot || element instanceof HTMLIFrameElement
            );
            const content =
              host instanceof HTMLIFrameElement
                ? host.contentDocument?.body
                : host?.shadowRoot;
            return (
              Boolean(content?.textContent) &&
              tile.getBoundingClientRect().height > 0
            );
          })
          .catch(() => false)
      )
      .toBe(true);
    // Two frames let the late preview paint, and so record any shift it caused.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        )
    );
    const total = await page.evaluate(() =>
      (window as unknown as { shiftTotal: () => number }).shiftTotal()
    );
    expect(total).toBeLessThan(0.05);
  });

  test("renders Gallery previews with React, writing their CSS into each preview's shadow root", async ({
    page,
  }) => {
    test.skip(
      CUSTOM_CONFIG,
      "needs the repository config, whose packs' style adapter has a live context"
    );
    await page.goto(`${site.url}#/docs/gallery`);
    await expect(page.getByText('Rendered with React.')).toBeVisible();
    const preview = page.locator('[title="React preview"]').first();
    await expect
      .poll(() =>
        preview.evaluate((host) =>
          [...(host.shadowRoot?.querySelectorAll('style') ?? [])]
            .map(({ textContent }) => textContent ?? '')
            .join('')
        )
      )
      .toMatch(/\.[\w-]+\s*\{/);
    const leaked = await preview.evaluate((host) => {
      const head = [...document.head.querySelectorAll('style')]
        .map(({ textContent }) => textContent ?? '')
        .join('');
      const classes = new Set(
        [...(host.shadowRoot?.querySelectorAll('[class]') ?? [])].flatMap(
          (element) => [...element.classList]
        )
      );
      return [...classes].filter((name) =>
        new RegExp(`\\.${name}(?![\\w-])`).test(head)
      );
    });
    expect(leaked).toEqual([]);
  });

  test('resizes the stacked Workbench by dragging its handle with a finger', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    try {
      const page = await context.newPage();
      await page.goto(`${site.url}${EDIT_ROUTE}`);
      await expectMonacoReady(page);

      const editor = page.getByRole('region', { name: 'Source editor' });
      const before = (await editor.boundingBox())!;
      const hitsEditor = await page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest('[aria-label="Source editor"]') != null,
        { x: before.x + before.width / 2, y: before.y + before.height / 2 }
      );
      expect(hitsEditor).toBe(true);

      const handle = (await page
        .locator('.euiResizableButton')
        .first()
        .boundingBox())!;
      expect(handle.height).toBeGreaterThanOrEqual(44);
      const scrollTop = () =>
        page
          .locator('main')
          .first()
          .evaluate((main) => main.scrollTop);
      const scrolledBefore = await scrollTop();

      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      for (let step = 1; step <= 10; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x, y: y + step * 12 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });

      await expect
        .poll(async () => (await editor.boundingBox())!.height)
        .toBeGreaterThan(before.height + 60);
      expect(await scrollTop()).toBe(scrolledBefore);
    } finally {
      await context.close();
    }
  });

  test('keeps the Reference example usable on a mobile viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${site.url}#/docs/slidePipeline/0`);
    const header = page.locator('header').first();
    const examples = page.getByRole('region', { name: 'Examples' });
    const views = examples.getByRole('group', { name: 'Example view' });

    await expect(header).toBeVisible();
    const outline = page.getByRole('navigation', { name: 'On this page' });
    const [outlineBox, examplesBox] = await Promise.all([
      outline.boundingBox(),
      examples.boundingBox(),
    ]);
    expect(outlineBox!.y + outlineBox!.height).toBeLessThanOrEqual(
      examplesBox!.y
    );
    await expect
      .poll(() =>
        header.evaluate((element) => element.scrollWidth <= element.clientWidth)
      )
      .toBe(true);
    await expect(
      page.getByRole('button', { name: 'Primitive navigation' })
    ).toHaveAttribute('aria-expanded', 'false');
    await expect(
      views.getByRole('button', { name: 'Example source' })
    ).toBeVisible();

    await views.getByRole('button', { name: 'Example source' }).click();
    await expect(examples.getByRole('tabpanel')).toBeVisible();
    const rendered = views.getByRole('button', { name: 'Rendered' });
    await rendered.focus();
    await page.keyboard.press('Enter');
    await expect(rendered).toHaveAttribute('aria-pressed', 'true');
  });

  test('scrolls a long validation list within the workbench footer', async ({
    page,
  }) => {
    test.skip(CUSTOM_CONFIG, 'needs the repository slides pack');
    await page.setViewportSize({ width: 1440, height: 720 });
    await page.goto(`${site.url}#/dev/slideLayers/0`);
    await expectMonacoReady(page);
    await page
      .getByRole('group', { name: 'Source format' })
      .getByRole('button', { name: 'JSON' })
      .click();
    await editor(page).locator('.view-lines').click();
    await expect(async () => {
      await page.keyboard.press('Control+A');
      await expect(editor(page).locator('.selected-text').first()).toBeVisible({
        timeout: 1000,
      });
    }).toPass();
    await page.keyboard.press('Backspace');
    // Within every list bound, since an oversized list reports its size alone.
    await page.keyboard.insertText(
      JSON.stringify({
        type: 'slideLayers',
        layers: Array(6).fill({ chips: Array(6).fill({}) }),
      })
    );
    // JSON mode auto-closes the leading brace and quote after the cursor.
    await page.keyboard.press('Control+Shift+End');
    await page.keyboard.press('Delete');

    const errors = page.getByRole('region', { name: 'Validation errors' });
    await expect(errors.getByRole('listitem').nth(20)).toBeAttached();
    expect(
      await errors.evaluate(
        (element) => element.scrollHeight > element.clientHeight
      )
    ).toBe(true);
    const last = errors.getByRole('listitem').last();
    await expect(last).not.toBeInViewport();
    await errors.focus();
    await page.keyboard.press('End');
    await expect(last).toBeInViewport();

    await page.getByRole('button', { name: 'Props', exact: true }).click();
    const reference = page.getByRole('region', {
      name: 'Primitive prop reference',
    });
    await expect(reference.getByRole('table')).toBeInViewport();
    await reference
      .getByRole('tab', { name: 'SlideLayers.Layer', exact: true })
      .click();
    await expect(
      reference.getByRole('tabpanel', {
        name: 'SlideLayers.Layer',
        exact: true,
      })
    ).toContainText('owner');
  });

  test("keeps each Gallery tile's Workbench button inside its tile in three narrow columns", async ({
    page,
  }) => {
    test.skip(
      CUSTOM_CONFIG,
      'needs a group with at least three examples, as the repository pack has'
    );
    await page.setViewportSize({ width: 800, height: 900 });
    await page.goto(`${site.url}#/docs/gallery`);
    const tiles = page.locator('main .euiPanel:has([inert])');
    await expect(tiles.first()).toBeVisible();
    for (const tile of await tiles.all()) {
      await expect(
        tile.getByRole('link', { name: /^Open .+ in Workbench$/ })
      ).toBeVisible();
    }
    const measured = await tiles.evaluateAll((panels) =>
      panels.map((panel) => {
        const tile = panel.getBoundingClientRect();
        const link = panel
          .querySelector('a[aria-label$=" in Workbench"]')
          ?.getBoundingClientRect();
        return {
          top: tile.top,
          inside: Boolean(
            link && link.left >= tile.left && link.right <= tile.right
          ),
        };
      })
    );
    const [first] = measured;
    expect(measured.filter(({ top }) => top === first!.top)).toHaveLength(3);
    expect(measured.filter(({ inside }) => !inside)).toEqual([]);
    expect(
      await page
        .locator('main')
        .first()
        .evaluate(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth)
    ).toBe(true);
  });
});
