/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The one module that composes the charts pack with this engine, for an Isomer Studio config.

import {
  type ChartsRenderContext,
  createChartsPack,
  createChartsStudio,
} from '@elastic/isomer-primitives-charts';

import { createElasticChartsNodeRenderer } from './node';
import { createElasticChartsRenderer } from './renderer';
import { ELASTIC_CHARTS_STYLESHEET_FILES } from './shared/page';

type StudioPreset = ReturnType<typeof createChartsStudio>;

const live = createElasticChartsRenderer();

/**
 * The charts pack's Studio preset with every preview drawn by Elastic Charts: React previews by the browser renderer,
 * in the Studio's color mode, and the HTML and Snapshot previews, PNGs and `check` by the static one, which
 * `renderChart` draws in a browser as on Node. Tag clouds draw live in React previews and as their summary elsewhere.
 */
export const elasticChartsStudio: StudioPreset = {
  ...createChartsStudio(
    createChartsPack({
      sceneRenderers: [
        {
          ...createElasticChartsNodeRenderer(),
          id: 'elastic-charts-static',
          environments: ['node', 'browser'],
        },
      ],
    })
  ),
  name: 'Elastic Charts',
  stylesheetFiles: ELASTIC_CHARTS_STYLESHEET_FILES,
  reactContext: (context, { theme }) => {
    const { sceneRenderers = [] } = context as ChartsRenderContext;
    const fields: Pick<ChartsRenderContext, 'scheme' | 'sceneRenderers'> = {
      scheme: theme,
      sceneRenderers: [live, ...sceneRenderers],
    };
    return fields;
  },
};
