/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { existsSync } from 'node:fs';

import {
  chartsFrame,
  chartsPack,
  type ChartsRenderContext,
  chartsStudio,
  tagCloudExamples,
  xyChartExamples,
} from '@elastic/isomer-primitives-charts';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import { ELASTIC_CHARTS_HOST_RULES } from './shared/page';
import { elasticChartsStudio } from './studio';

const [studioPack] = elasticChartsStudio.packs ?? [];
if (!studioPack) {
  throw new Error('The preset brings a pack.');
}
const runtimeOf = (pack: typeof chartsPack) =>
  createIsomerRuntime({ packs: [pack], frames: { charts: chartsFrame } });
// The preset lists its pack erased; it is what `createChartsPack` returns.
const engine = runtimeOf(studioPack as typeof chartsPack);
const summary = runtimeOf(chartsPack);

const [xyExample] = xyChartExamples;
const [tagCloudExample] = tagCloudExamples;
if (!xyExample || !tagCloudExample) {
  throw new Error('The charts pack has xy and tag cloud examples.');
}
const view = (node: PrimitiveNode): Composition => ({
  type: 'composition',
  body: [node],
});

describe('elasticChartsStudio', () => {
  it('draws HTML and snapshot charts with Elastic Charts, where the charts pack alone draws its summary', () => {
    const composition = view(xyExample.node);
    for (const html of [
      engine.surfaces.html.render(composition).html,
      engine.surfaces.snapshot.render(composition).html,
    ]) {
      expect(html).toContain('echChart');
      expect(html).toContain('<svg');
    }
    expect(summary.surfaces.html.render(composition).html).not.toContain(
      'echChart'
    );
  });

  it('leaves a tag cloud, which renderChart cannot draw, to its summary off React', () => {
    const { html } = engine.surfaces.html.render(view(tagCloudExample.node));
    expect(html).not.toContain('echChart');
    expect(html).toBe(
      summary.surfaces.html.render(view(tagCloudExample.node)).html
    );
  });

  it("keeps the charts preset's frame and previews", () => {
    expect(elasticChartsStudio.frames).toEqual(chartsStudio.frames);
    expect(elasticChartsStudio.previewExample?.(xyExample.node)).toEqual(
      chartsStudio.previewExample?.(xyExample.node)
    );
    expect(
      elasticChartsStudio.previewExample?.({ type: 'titleSlide' })
    ).toBeUndefined();
    expect(elasticChartsStudio.snapshotFrame?.(view(xyExample.node))).toBe(
      'charts'
    );
  });

  it("sets the live renderer ahead of the context's own, and the Studio's color mode, and nothing else", () => {
    const own: NonNullable<ChartsRenderContext['sceneRenderers']>[number] = {
      id: 'own',
      environments: ['browser'],
      supports: () => true,
      render: () => null,
    };
    const start: ChartsRenderContext = {
      sceneRenderers: [own],
      locale: 'fr',
    };
    const fields = elasticChartsStudio.reactContext?.(start, {
      root: {} as ShadowRoot,
      theme: 'dark',
    }) as ChartsRenderContext;
    expect(Object.keys(fields).sort()).toEqual(['sceneRenderers', 'scheme']);
    expect(fields.scheme).toBe('dark');
    expect(fields.sceneRenderers?.map(({ id }) => id)).toEqual([
      'elastic-charts',
      'own',
    ]);
  });

  it("styles previews with Elastic Charts' stylesheet for each color mode, then the host rules", () => {
    const [themes, rules] = elasticChartsStudio.stylesheetFiles ?? [];
    expect(rules).toEqual({ css: ELASTIC_CHARTS_HOST_RULES });
    if (!themes || typeof themes === 'string' || 'css' in themes) {
      throw new Error('The first entry names a file per color mode.');
    }
    for (const path of [themes.light, themes.dark]) {
      expect(existsSync(require.resolve(path))).toBe(true);
    }
  });
});
