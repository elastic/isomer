/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import { COMPILED_RESULT } from '../src/model/compile_jsx';
import { MAX_SOURCE_BYTES } from '../src/model/compose_link';

import type { StaticServer } from './serve_static';
import { serveStatic } from './serve_static';

// Playwright loads this spec as CommonJS: the package has no `"type": "module"`.
const packageDir = resolve(__dirname, '..');
const repoRoot = resolve(packageDir, '../..');

/** Overridable so the packed-consumer check can drive its own install and config. */
const CLI = process.env.STUDIO_CLI ?? join(packageDir, 'bin/isomer-studio.js');
const CONFIG =
  process.env.STUDIO_CONFIG ??
  join(repoRoot, 'packages/isomer-primitives-slides/isomer-studio.config.ts');
const BASE = process.env.STUDIO_BASE ?? '/sub/path/';
const PREBUILT_SITE = process.env.STUDIO_SITE;
const EDIT_ROUTE = process.env.STUDIO_EDIT_ROUTE ?? '#/dev/slideHeading/0';
const APP_ID = process.env.STUDIO_APP_ID ?? 'decks';
const MAX_DEV_BODY_BYTES = 8 * 1024 * 1024;
const APP_TITLE = process.env.STUDIO_APP_TITLE ?? 'Decks';
/** A page the app lists in the nav, as `title` and `path`, and the heading it shows if one is known, when it has one. */
const APP_PAGE: { title: string; path: string; heading?: string } | undefined =
  process.env.STUDIO_CONFIG
    ? process.env.STUDIO_APP_PAGE_TITLE && process.env.STUDIO_APP_PAGE_PATH
      ? {
          title: process.env.STUDIO_APP_PAGE_TITLE,
          path: process.env.STUDIO_APP_PAGE_PATH,
        }
      : undefined
    : undefined;
/** A font family the app's global CSS loads with `url()`, when it has one. */
const APP_FONT = process.env.STUDIO_APP_FONT;
/** The name of a button in the app that opens an EUI popover, when it has one. */
const APP_POPOVER = process.env.STUDIO_APP_POPOVER;
/** The test id of an app element whose Emotion `css` prop sets `color: rgb(1, 2, 3)`, when it has one. */
const APP_EMOTION = process.env.STUDIO_APP_EMOTION;
const SKIP_DEV = process.env.STUDIO_DEV === '0';

const EDITED_TEXT = 'Edited by the smoke test';
type StartedDev = { url: string; child: ChildProcess; output: () => string };

const runCli = (
  args: readonly string[],
  nodeArgs: readonly string[] = []
): Promise<string> =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [...nodeArgs, CLI, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolvePromise(output)
        : reject(
            new Error(
              `isomer-studio ${args.join(' ')} exited ${code}:\n${output}`
            )
          )
    );
  });

const startDev = (config = CONFIG): Promise<StartedDev> =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [CLI, 'dev', '--port', '0', '--config', config],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let output = '';
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const [, url] = /Isomer Studio: (http\S+)/.exec(output) ?? [];
      if (url) {
        resolvePromise({ url, child, output: () => output });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('close', (code) =>
      reject(new Error(`isomer-studio dev exited ${code}:\n${output}`))
    );
  });

/** Every failed response, console error and uncaught error on `page`. */
const watchProblems = (page: Page): string[] => {
  const problems: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) {
      problems.push(
        `${response.status()} ${response.request().method()} ${response.url()}`
      );
    }
  });
  page.on('console', (message) => {
    // Playwright's trace recorder tries to script the HTML surface's sandboxed frame.
    const isTraceRecorder = message
      .text()
      .startsWith("Blocked script execution in 'about:srcdoc'");
    if (message.type() === 'error' && !isTraceRecorder) {
      problems.push(`console error: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) =>
    problems.push(`page error: ${error.message}`)
  );
  return problems;
};

const editor = (page: Page) => page.locator('.monaco-editor').first();

const expectMonacoReady = async (page: Page) => {
  await expect(editor(page)).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(document.fonts).some(
          ({ family, status }) =>
            family.replace(/"/g, '') === 'codicon' && status === 'loaded'
        )
      )
    )
    .toBe(true);
};

const expectSlackStyled = async (page: Page) => {
  const slack = page.getByRole('region', { name: 'Slack preview' });
  await expect(slack).toBeVisible();
  const styled = await slack.evaluate((section) => {
    const sheet = Array.from(document.styleSheets).find(({ href }) =>
      href?.endsWith('/slack.css')
    );
    if (!sheet) {
      return 0;
    }
    const selectors = Array.from(sheet.cssRules).flatMap((rule) =>
      rule instanceof CSSStyleRule ? [rule.selectorText] : []
    );
    return Array.from(section.querySelectorAll('*')).filter((element) =>
      selectors.some((selector) => {
        try {
          return element.matches(selector);
        } catch {
          return false;
        }
      })
    ).length;
  });
  expect(
    styled,
    'elements in the Slack preview that slack.css styles'
  ).toBeGreaterThan(0);
};

const pngPreview = (page: Page) =>
  page.getByRole('img', { name: 'PNG preview' });

const expectPngLoaded = async (page: Page) => {
  await expect(pngPreview(page)).toBeVisible();
  await expect
    .poll(() =>
      pngPreview(page).evaluate((image: HTMLImageElement) => image.naturalWidth)
    )
    .toBeGreaterThan(0);
};

/**
 * Rewrites the first string literal in the editor, which every example of the edited primitive has.
 * The source goes back on one line so Monaco's soft wrap and auto-indent can't change it.
 */
const editFirstString = async (page: Page) => {
  const source = (await editor(page).locator('.view-lines').innerText())
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, '><');
  const edited = source.replace(/"[^"]*"/, JSON.stringify(EDITED_TEXT));
  expect(edited).not.toBe(source);
  await editor(page).locator('.view-lines').click();
  await expect(async () => {
    // The Desktop Chrome device reports Windows, so Monaco binds select-all to Control on every host.
    await page.keyboard.press('Control+A');
    await expect(editor(page).locator('.selected-text').first()).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  await page.keyboard.insertText(edited);
};

const reactPreview = (page: Page) => page.locator('[title="HTML preview"]');

const navigateApp = async (page: Page, url: string) => {
  await page.goto(url);
  await page
    .getByTestId('home')
    .getByRole('link', { name: APP_TITLE, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`#/app/${APP_ID}/$`));
  await page.goto(`${url}#/dev`);
  await page.getByRole('button', { name: APP_TITLE, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/app/${APP_ID}/$`));

  if (APP_PAGE) {
    const entry = page
      .getByRole('list', { name: `${APP_TITLE} pages` })
      .getByRole('button', { name: APP_PAGE.title, exact: true });
    await entry.click();
    await expect(page).toHaveURL(
      new RegExp(`#/app/${APP_ID}/${APP_PAGE.path}$`)
    );
    await expect(entry).toHaveAttribute('aria-current', 'page');
    if (APP_PAGE.heading) {
      await expect(
        page.locator('main').getByRole('heading', {
          name: APP_PAGE.heading,
          exact: true,
        })
      ).toBeVisible();
    }
  }
};

const exerciseApp = async (page: Page, url: string) => {
  await page.goto(`${url}#/app/${APP_ID}/a/b`);
  await expect(page).toHaveURL(new RegExp(`#/app/${APP_ID}/a/b$`));
  const main = page.locator('main').first();

  await expect
    .poll(
      () =>
        main.evaluate(
          (element) =>
            Array.from(element.querySelectorAll('*')).filter(
              (node) => (node.shadowRoot?.textContent ?? '').trim().length > 0
            ).length
        ),
      { message: 'Preview hosts with rendered output in a shadow root' }
    )
    .toBeGreaterThan(0);

  const styled = await main.evaluate((element) => {
    const selectors = Array.from(document.styleSheets).flatMap((sheet) => {
      try {
        return Array.from(sheet.cssRules).flatMap((rule) =>
          rule instanceof CSSStyleRule &&
          /^\.[\w-]+$/.test(rule.selectorText) &&
          !rule.selectorText.startsWith('.css-') &&
          !rule.selectorText.startsWith('.eui')
            ? [rule.selectorText]
            : []
        );
      } catch {
        return [];
      }
    });
    return Array.from(element.querySelectorAll('[class]')).filter((node) =>
      selectors.some((selector) => node.matches(selector))
    ).length;
  });
  expect(styled, "elements the app's own stylesheets style").toBeGreaterThan(0);

  if (APP_FONT) {
    await expect
      .poll(() =>
        page.evaluate(
          (family) =>
            Array.from(document.fonts).some(
              (font) =>
                font.family.replace(/"/g, '') === family &&
                font.status === 'loaded'
            ),
          APP_FONT
        )
      )
      .toBe(true);
  }
  if (APP_EMOTION) {
    await expect(page.getByTestId(APP_EMOTION)).toHaveCSS(
      'color',
      'rgb(1, 2, 3)'
    );
  }
  if (APP_POPOVER) {
    await page.getByRole('button', { name: APP_POPOVER }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  }
};

let builtSite: Promise<string> | undefined;
let builtSiteDir: string | undefined;

/** One `build` of {@link CONFIG}, shared by every group that serves it statically. */
const buildSite = (): Promise<string> => {
  if (PREBUILT_SITE !== undefined) {
    return Promise.resolve(PREBUILT_SITE);
  }
  builtSite ??= (async () => {
    builtSiteDir = mkdtempSync(join(tmpdir(), 'isomer-studio-site-'));
    const dir = join(builtSiteDir, 'site');
    await runCli(['build', '--config', CONFIG, '--out', dir, '--base', BASE]);
    return dir;
  })();
  return builtSite;
};

test.afterAll(() => {
  if (builtSiteDir) {
    rmSync(builtSiteDir, { recursive: true, force: true });
  }
});

/** Where a card's render sits inside the frame's padding, and anything in the frame that could scroll. */
const layoutOf = (page: Page, name: string) =>
  page
    .getByRole('region', { name })
    .locator('[data-test-subj="surfaceFrame"]')
    .evaluate((frame) => {
      const box = frame.getBoundingClientRect();
      const style = getComputedStyle(frame);
      const inner = {
        top: box.top + parseFloat(style.paddingTop),
        bottom: box.bottom - parseFloat(style.paddingBottom),
        left: box.left + parseFloat(style.paddingLeft),
        right: box.right - parseFloat(style.paddingRight),
      };
      const render = frame.firstElementChild!.getBoundingClientRect();
      const scrollable = Array.from(frame.querySelectorAll('*')).filter(
        (element) => {
          const { overflowX, overflowY } = getComputedStyle(element);
          return (
            (/auto|scroll/.test(overflowX) &&
              element.scrollWidth > element.clientWidth) ||
            (/auto|scroll/.test(overflowY) &&
              element.scrollHeight > element.clientHeight)
          );
        }
      ).length;
      return {
        height: inner.bottom - inner.top,
        inset: inner.left - box.left,
        topGap: render.top - inner.top,
        bottomGap: inner.bottom - render.bottom,
        leftGap: render.left - inner.left,
        rightGap: inner.right - render.right,
        scrollable,
      };
    });

test.describe('static build', () => {
  let site: StaticServer;

  test.beforeAll(async () => {
    site = await serveStatic(await buildSite(), BASE);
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
    test.skip(
      Boolean(process.env.STUDIO_CONFIG),
      'uses the slides pack copy enhancement'
    );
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
      Boolean(process.env.STUDIO_CONFIG),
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

  test('scrolls a long validation list within the workbench footer', async ({
    page,
  }) => {
    test.skip(
      Boolean(process.env.STUDIO_CONFIG),
      'needs the repository slides pack'
    );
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

  test("keeps each Gallery tile's Workbench button inside its tile in three narrow columns", async ({
    page,
  }) => {
    test.skip(
      Boolean(process.env.STUDIO_CONFIG),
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

test.describe('decks', () => {
  test.skip(
    Boolean(process.env.STUDIO_CONFIG),
    'needs the repository slides pack'
  );

  let site: StaticServer;

  test.beforeAll(async () => {
    site = await serveStatic(await buildSite(), BASE);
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
    test.skip(
      Boolean(process.env.STUDIO_CONFIG),
      'needs the repository slides pack'
    );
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

test.describe('charts', () => {
  test.skip(
    Boolean(process.env.STUDIO_CONFIG),
    "needs the repository's config, which draws charts with Elastic Charts"
  );

  const ROOT_CONFIG = join(repoRoot, 'isomer-studio.config.ts');
  let dev: StartedDev | undefined;
  let site: StaticServer;
  let siteDir: string;

  test.beforeAll(async () => {
    siteDir = mkdtempSync(join(tmpdir(), 'isomer-studio-charts-'));
    const out = join(siteDir, 'site');
    await runCli([
      'build',
      '--config',
      ROOT_CONFIG,
      '--out',
      out,
      '--base',
      BASE,
    ]);
    site = await serveStatic(out, BASE);
    if (!SKIP_DEV) {
      dev = await startDev(ROOT_CONFIG);
    }
  });

  test.afterAll(async () => {
    dev?.child.removeAllListeners('close');
    dev?.child.kill('SIGTERM');
    await site.close();
    rmSync(siteDir, { recursive: true, force: true });
  });

  const lightness = (color: string) => {
    const [r, g, b] = color.match(/\d+/g)!.map(Number);
    return (r! + g! + b!) / 3;
  };

  /** A Gallery chart drawn by Elastic Charts, styled by `stylesheetFiles` in its preview and on the page. */
  const expectChartsDrawn = async (
    page: Page,
    url: string,
    colorScheme: 'light' | 'dark'
  ) => {
    const problems = watchProblems(page);
    await page.emulateMedia({ colorScheme });
    await page.goto(`${url}#/docs/gallery/Charts`);
    const preview = page
      .locator('[title="React preview"]')
      .filter({ has: page.locator('.echChart canvas') })
      .first();
    await expect
      .poll(() =>
        preview
          .locator('.echChart canvas')
          .first()
          .evaluate((canvas) => canvas.getBoundingClientRect().height)
      )
      .toBeGreaterThan(0);
    const styled = await preview.evaluate((host) => {
      const hasRule = (sheets: readonly CSSStyleSheet[], selector: string) =>
        sheets.some((sheet) =>
          [...sheet.cssRules].some(({ cssText }) =>
            cssText.startsWith(selector)
          )
        );
      return {
        preview: hasRule(
          [...(host.shadowRoot?.styleSheets ?? [])],
          '.echChart'
        ),
        page: hasRule([...document.styleSheets], '.echTooltip'),
      };
    });
    expect(styled).toEqual({ preview: true, page: true });
    const background = await preview
      .locator('.echChartBackground')
      .first()
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(lightness(background) > 128).toBe(colorScheme === 'light');
    expect(problems).toEqual([]);
  };

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`draws Gallery charts with Elastic Charts in a static build, in the ${colorScheme} color mode`, async ({
      page,
    }) => {
      await expectChartsDrawn(page, site.url, colorScheme);
    });

    test(`draws Gallery charts with Elastic Charts under dev, in the ${colorScheme} color mode`, async ({
      page,
    }) => {
      test.skip(SKIP_DEV, 'STUDIO_DEV=0');
      await expectChartsDrawn(page, dev!.url, colorScheme);
    });
  }

  test("serves the config's stylesheet files under dev, and neither its CSS text nor anything past them", async ({
    request,
  }) => {
    test.skip(SKIP_DEV, 'STUDIO_DEV=0');
    const dark = await request.get(`${dev!.url}stylesheets/0-dark.css`);
    expect(dark.ok()).toBe(true);
    expect(dark.headers()['content-type']).toContain('text/css');
    expect(await dark.text()).toContain('.echTooltip');
    for (const path of ['stylesheets/1-light.css', 'stylesheets/2-light.css']) {
      expect((await request.get(`${dev!.url}${path}`)).status(), path).toBe(
        404
      );
    }
  });

  /** Every word the markup shows, outside its stylesheets. */
  const wordsOfMarkup = (html: string) =>
    html
      .replace(/<style[\s\S]*?<\/style>/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
        String.fromCodePoint(parseInt(hex, 16))
      )
      .replace(/&#(\d+);/g, (_, code: string) =>
        String.fromCodePoint(Number(code))
      )
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .split(/\s+/)
      .filter(Boolean);

  test('draws Workbench HTML previews with Elastic Charts in a browser, as Node draws them', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await page.emulateMedia({ colorScheme: 'light' });
    // The repository's built packages, which Node draws the same compositions with.
    const load = createRequire(join(repoRoot, 'package.json'));
    const { elasticChartsStudio } = load(
      '@elastic/isomer-charts-elastic/studio'
    ) as typeof import('@elastic/isomer-charts-elastic/studio');
    const charts = load(
      '@elastic/isomer-primitives-charts'
    ) as typeof import('@elastic/isomer-primitives-charts');
    const { createIsomerRuntime } = load(
      '@elastic/isomer-runtime'
    ) as typeof import('@elastic/isomer-runtime');
    const node = createIsomerRuntime({
      packs: [...(elasticChartsStudio.packs ?? [])],
    });

    let width: number | undefined;
    for (const [type, examples] of [
      ['xyChart', charts.xyChartExamples],
      ['partitionChart', charts.partitionChartExamples],
      ['heatmap', charts.heatmapExamples],
      ['gauge', charts.gaugeExamples],
    ] as const) {
      await page.goto(`${site.url}#/dev/${type}/0`);
      const preview = page.locator('[title="HTML preview"]').first();
      const chart = preview.locator('.echChart').first();
      await expect(chart.locator('svg').first()).toBeVisible();
      const drawn = await preview.evaluate((host) => {
        const root = host.shadowRoot!;
        const echChart = root.querySelector<HTMLElement>('.echChart')!;
        return {
          layout: Number.parseFloat(echChart.style.width),
          host: host.clientWidth,
          html: root.querySelector('div')!.innerHTML,
        };
      });
      // An xy chart draws at the width the preview lays out in, which every preview here shares.
      width ??= drawn.layout;
      expect(drawn.layout, type).toBeLessThanOrEqual(drawn.host);
      const [example] = examples;
      const markup = node.surfaces.html.render(
        { type: 'view', body: [example!.node], theme: 'light' },
        { width, minify: false }
      ).html;
      expect(wordsOfMarkup(drawn.html), type).toEqual(wordsOfMarkup(markup));
    }
    expect(problems).toEqual([]);
  });
});

test.describe('preview layout', () => {
  test.skip(
    SKIP_DEV || Boolean(process.env.STUDIO_CONFIG),
    'needs the repository fixture pack'
  );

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

test.describe('dev server reload', () => {
  test.skip(
    SKIP_DEV || Boolean(process.env.STUDIO_CONFIG),
    'needs the repository fixture pack'
  );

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

test.describe('snapshot frames', () => {
  test.skip(
    SKIP_DEV || Boolean(process.env.STUDIO_CONFIG),
    'needs the repository fixture pack'
  );

  let dir: string;
  let dev: StartedDev;

  const writeOptions = async (dividerFrame: string) => {
    // Vite ignores another write to the same file within its 50ms watcher debounce.
    await delay(100);
    writeFileSync(
      join(dir, 'options.ts'),
      `export const dividerFrame = ${JSON.stringify(dividerFrame)};\n`
    );
  };

  test.beforeAll(async () => {
    const artifacts = join(packageDir, '.artifacts');
    mkdirSync(artifacts, { recursive: true });
    dir = mkdtempSync(join(artifacts, 'isomer-studio-frames-'));
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ type: 'commonjs' })
    );
    await writeOptions('rule');
    writeFileSync(
      join(dir, 'frames_app.ts'),
      [
        "import { createElement } from 'react';",
        '',
        'const previews = [',
        "  ['Callout', { type: 'callout', body: 'Framed callout.' }],",
        "  ['Divider', { type: 'divider' }],",
        '] as const;',
        '',
        'const FramesApp = ({ Surface }: { Surface: (props: object) => unknown }) =>',
        "  createElement('div', null, ...previews.map(([label, node]) =>",
        "    createElement('section', { key: label, 'aria-label': label },",
        "      createElement(Surface, { surface: 'snapshot', composition: { type: 'view', body: [node] } }))));",
        '',
        'export default FramesApp;',
        '',
      ].join('\n')
    );
    writeFileSync(
      join(dir, 'isomer-studio.config.ts'),
      [
        "import { createElement } from 'react';",
        "import { createIsomerRuntime } from '@elastic/isomer-runtime';",
        `import { componentsPack } from ${JSON.stringify(join(packageDir, 'src/fixtures/components_pack'))};`,
        "import { dividerFrame } from './options';",
        '',
        '// Each frame draws one node type alone, so a node drawn in the wrong frame fails.',
        'const frameOf = (name: string, accepts: string) => ({',
        '  defaultWidth: 320,',
        '  theme: { light: undefined, dark: undefined },',
        '  estimateHeight: () => 100,',
        '  validateBody: (body: readonly { type: string }[]) =>',
        '    body.filter(({ type }) => type !== accepts).map(({ type }) => `draws no ${type}`),',
        "  wrap: (_header: unknown, body: unknown) => createElement('div', { 'data-frame': name }, body),",
        '});',
        '',
        'export default {',
        "  title: 'Frames',",
        '  images: false,',
        "  apps: [{ id: 'frames', title: 'Frames', load: () => import('./frames_app') }],",
        '  runtime: createIsomerRuntime({',
        '    packs: [componentsPack],',
        "    frames: { card: frameOf('card', 'callout'), rule: frameOf('rule', 'divider'), ruleAlt: frameOf('ruleAlt', 'divider') },",
        "    defaultFrame: 'card',",
        '  }),',
        '  snapshotFrame: ({ body }: { body: readonly { type: string }[] }) =>',
        "    body.every(({ type }) => type === 'divider') ? dividerFrame : undefined,",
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

  /** The `data-frame` the snapshot preview in the `label` section was drawn in. */
  const frameIn = (page: Page, label: string) =>
    page
      .getByRole('region', { name: label })
      .locator('iframe[title="Snapshot preview"]')
      .contentFrame()
      .locator('[data-frame]')
      .getAttribute('data-frame');

  test('draws each snapshot preview in the frame snapshotFrame names, and follows a changed selector', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await page.goto(`${dev.url}#/app/frames/`);
    await expect.poll(() => frameIn(page, 'Callout')).toBe('card');
    await expect.poll(() => frameIn(page, 'Divider')).toBe('rule');

    await writeOptions('ruleAlt');

    await expect
      .poll(() => frameIn(page, 'Divider'), { timeout: 60_000 })
      .toBe('ruleAlt');
    await expect.poll(() => frameIn(page, 'Callout')).toBe('card');
    await expect(page.getByText(/cannot draw/)).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});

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
    const prebuilt = process.env.STUDIO_BROWSER_ONLY_SITE;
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
