/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A chart drawn on the server for `theme: 'auto'`, in Chromium under each inherited `color-scheme`.

import {
  chartsFrame,
  createChartsPack,
} from '@elastic/isomer-primitives-charts';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { expect, test } from '@playwright/test';

import { createElasticChartsNodeRenderer } from '../src/node';

const columns = [
  { id: 'time', label: '@timestamp', type: 'date', role: 'dimension' },
  { id: 'errors', label: 'Errors', type: 'number', role: 'metric' },
];
const chart = (rows: unknown[]) => ({
  type: 'xyChart',
  title: 'Error rate',
  data: { columns, rows },
  layers: [{ kind: 'data', mark: 'bar', x: 'time', y: [{ column: 'errors' }] }],
});

const autoHtml = (rows: unknown[]): string =>
  createIsomerRuntime({
    packs: [
      createChartsPack({ sceneRenderers: [createElasticChartsNodeRenderer()] }),
    ],
    frames: { charts: chartsFrame },
  }).surfaces.html.render(
    { type: 'composition', body: [chart(rows)] } as never,
    {
      theme: 'auto',
    }
  ).html;

const DARK = {
  background: 'rgb(17, 28, 44)',
  gridline: 'rgb(43, 57, 79)',
  text: 'rgb(142, 159, 188)',
};
const LIGHT = {
  background: 'rgb(255, 255, 255)',
  gridline: 'rgb(227, 232, 242)',
  text: 'rgb(81, 99, 129)',
};

const setScheme = (page: import('@playwright/test').Page, scheme: string) =>
  page.evaluate((value) => {
    document.getElementById('host')!.style.colorScheme = value;
  }, scheme);

test('an `auto` chart follows the inherited color-scheme, and a switch without a new render', async ({
  page,
}) => {
  await page.setContent(
    `<div id="host" style="color-scheme:dark">${autoHtml([
      ['2026-11-03T00:00:00Z', 12],
      ['2026-11-03T01:00:00Z', 87],
    ])}</div>`
  );
  const colors = () =>
    page.evaluate(() => {
      const computed = (selector: string) =>
        getComputedStyle(document.querySelector(selector)!);
      return {
        background: computed('.echChartBackground').backgroundColor,
        gridline: computed('.echChart svg path[stroke]').stroke,
        text: computed('.echChart svg text').fill,
      };
    });
  expect(await colors()).toEqual(DARK);
  await setScheme(page, 'light');
  expect(await colors()).toEqual(LIGHT);
  await setScheme(page, 'dark');
  expect(await colors()).toEqual(DARK);
});

test('an empty `auto` chart follows the inherited color-scheme', async ({
  page,
}) => {
  await page.setContent(
    `<div id="host" style="color-scheme:dark">${autoHtml([])}</div>`
  );
  const colors = () =>
    page.evaluate(() => {
      const { backgroundColor, color } = getComputedStyle(
        document.querySelector('[role="img"]')!
      );
      return { backgroundColor, color };
    });
  const dark = await colors();
  await setScheme(page, 'light');
  const light = await colors();
  expect(light.backgroundColor).not.toBe(dark.backgroundColor);
  expect(light.color).not.toBe(dark.color);
});
