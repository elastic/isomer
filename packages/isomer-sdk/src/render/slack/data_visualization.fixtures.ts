/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackDataVisualizationBlock } from './blocks';

/** A one-segment pie, with `overrides`. */
export const pie = (
  overrides: Partial<SlackDataVisualizationBlock> = {}
): SlackDataVisualizationBlock => ({
  type: 'data_visualization',
  title: 'Share',
  chart: { type: 'pie', segments: [{ label: 'a', value: 1 }] },
  ...overrides,
});

/** A line chart over `categories`, each series' `values` in category order. */
export const line = (
  categories: string[],
  series: { name: string; values: number[] }[],
  axis: { x_label?: string; y_label?: string } = {}
): SlackDataVisualizationBlock => ({
  type: 'data_visualization',
  title: 'Trend',
  chart: {
    type: 'line',
    series: series.map(({ name, values }) => ({
      name,
      data: values.map((value, index) => ({
        label: categories[index]!,
        value,
      })),
    })),
    axis_config: { categories, ...axis },
  },
});
