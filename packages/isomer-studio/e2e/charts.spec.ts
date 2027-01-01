/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Page } from '@playwright/test';

import type { StaticServer } from './serve_static';
import { serveStatic } from './serve_static';
import type { StartedDev } from './studio_helpers';
import {
  BASE,
  CUSTOM_CONFIG,
  expect,
  repoRoot,
  runCli,
  SKIP_DEV,
  startDev,
  test,
  watchProblems,
} from './studio_helpers';

test.describe('charts', () => {
  test.skip(
    CUSTOM_CONFIG,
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
        { type: 'composition', body: [example!.node], theme: 'light' },
        { width, minify: false }
      ).html;
      expect(wordsOfMarkup(drawn.html), type).toEqual(wordsOfMarkup(markup));
    }
    expect(problems).toEqual([]);
  });
});
