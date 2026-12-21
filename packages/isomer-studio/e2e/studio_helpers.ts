/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Page } from '@playwright/test';
import { expect, test as base } from '@playwright/test';

import type { StaticServer } from './serve_static';
import { serveStatic } from './serve_static';

// Playwright loads the specs as CommonJS: the package has no `"type": "module"`.
export const packageDir = resolve(__dirname, '..');
export const repoRoot = resolve(packageDir, '../..');

/** Overridable so the packed-consumer check can drive its own install and config. */
export const CLI =
  process.env.STUDIO_CLI ?? join(packageDir, 'bin/isomer-studio.js');
export const CONFIG =
  process.env.STUDIO_CONFIG ??
  join(repoRoot, 'packages/isomer-primitives-slides/isomer-studio.config.ts');
export const BASE = process.env.STUDIO_BASE ?? '/sub/path/';
export const PREBUILT_SITE = process.env.STUDIO_SITE;
export const EDIT_ROUTE =
  process.env.STUDIO_EDIT_ROUTE ?? '#/dev/slideHeading/0';
export const APP_ID = process.env.STUDIO_APP_ID ?? 'decks';
export const MAX_DEV_BODY_BYTES = 8 * 1024 * 1024;
export const APP_TITLE = process.env.STUDIO_APP_TITLE ?? 'Decks';
/** A page the app lists in the nav, as `title` and `path`, and the heading it shows if one is known, when it has one. */
export const APP_PAGE:
  { title: string; path: string; heading?: string } | undefined = process.env
  .STUDIO_CONFIG
  ? process.env.STUDIO_APP_PAGE_TITLE && process.env.STUDIO_APP_PAGE_PATH
    ? {
        title: process.env.STUDIO_APP_PAGE_TITLE,
        path: process.env.STUDIO_APP_PAGE_PATH,
      }
    : undefined
  : undefined;
/** A font family the app's global CSS loads with `url()`, when it has one. */
export const APP_FONT = process.env.STUDIO_APP_FONT;
/** The name of a button in the app that opens an EUI popover, when it has one. */
export const APP_POPOVER = process.env.STUDIO_APP_POPOVER;
/** The test id of an app element whose Emotion `css` prop sets `color: rgb(1, 2, 3)`, when it has one. */
export const APP_EMOTION = process.env.STUDIO_APP_EMOTION;
export const SKIP_DEV = process.env.STUDIO_DEV === '0';

export const EDITED_TEXT = 'Edited by the smoke test';
export type StartedDev = {
  url: string;
  child: ChildProcess;
  output: () => string;
};

export const runCli = (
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

export const startDev = (config = CONFIG): Promise<StartedDev> =>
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

/**
 * `isomer-studio dev` on `config`, written to a new directory with whatever `prepare` writes first.
 * The directory is inside the package, so the config resolves React and the runtime, but outside `node_modules`, which the dev server does not watch.
 */
export const startDevWithConfig = async (
  prefix: string,
  config: string,
  prepare: (dir: string) => unknown = () => undefined
): Promise<{ dev: StartedDev; dir: string; dispose: () => void }> => {
  const artifacts = join(packageDir, '.artifacts');
  mkdirSync(artifacts, { recursive: true });
  const dir = mkdtempSync(join(artifacts, prefix));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ type: 'commonjs' })
    );
    await prepare(dir);
    const configPath = join(dir, 'isomer-studio.config.ts');
    writeFileSync(configPath, config);
    const dev = await startDev(configPath);
    return {
      dev,
      dir,
      dispose: () => {
        dev.child.removeAllListeners('close');
        dev.child.kill('SIGTERM');
        remove();
      },
    };
  } catch (error) {
    remove();
    throw error;
  }
};

/** Every failed response, console error and uncaught error on `page`. */
export const watchProblems = (page: Page): string[] => {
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

export const editor = (page: Page) => page.locator('.monaco-editor').first();

export const expectMonacoReady = async (page: Page) => {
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

export const expectSlackStyled = async (page: Page) => {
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

export const pngPreview = (page: Page) =>
  page.getByRole('img', { name: 'PNG preview' });

export const expectPngLoaded = async (page: Page) => {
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
export const editFirstString = async (page: Page) => {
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

export const reactPreview = (page: Page) =>
  page.locator('[title="HTML preview"]');

export const navigateApp = async (page: Page, url: string) => {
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

export const exerciseApp = async (page: Page, url: string) => {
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

/** Set when the specs drive a consumer's config rather than the repository's. */
export const CUSTOM_CONFIG = Boolean(process.env.STUDIO_CONFIG);
/** A site CI built from the root config, which the browser-only test serves instead of building its own. */
export const BROWSER_ONLY_SITE = process.env.STUDIO_BROWSER_ONLY_SITE;

/** `test` with `builtSite`: one `build` of {@link CONFIG} per worker, or `STUDIO_SITE` when set. */
export const test = base.extend<object, { builtSite: string }>({
  builtSite: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from this pattern.
    async ({}, provide) => {
      if (PREBUILT_SITE !== undefined) {
        await provide(PREBUILT_SITE);
        return;
      }
      const root = mkdtempSync(join(tmpdir(), 'isomer-studio-site-'));
      try {
        const dir = join(root, 'site');
        await runCli([
          'build',
          '--config',
          CONFIG,
          '--out',
          dir,
          '--base',
          BASE,
        ]);
        await provide(dir);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    { scope: 'worker' },
  ],
});

/** Where a card's render sits inside the frame's padding, and anything in the frame that could scroll. */
export const layoutOf = (page: Page, name: string) =>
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

/** Serves `builtSite` at {@link BASE} around the calling describe's tests. */
export const serveBuiltSite = (): { readonly url: string } => {
  let server: StaticServer | undefined;
  test.beforeAll(async ({ builtSite }) => {
    server = await serveStatic(builtSite, BASE);
  });
  test.afterAll(async () => {
    await server?.close();
  });
  return {
    get url() {
      if (!server) {
        throw new Error('The built site is served only while its tests run.');
      }
      return server.url;
    },
  };
};

export { expect };
