/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { buildJsxShim } from '@elastic/isomer-sdk/author';
import { describe, expect, it } from 'vitest';

import { chartsPack, chartsPrimitives } from './pack';
import { gridExamples } from './primitives/grid';
import { xyChartExamples } from './primitives/xy_chart';

const shim = buildJsxShim(chartsPrimitives);

describe('chartsPrimitives', () => {
  it('matches the default pack', () => {
    expect(chartsPrimitives.map(({ type }) => type)).toEqual(
      chartsPack.primitives.map(({ type }) => type)
    );
  });

  it('types a component for every primitive', () => {
    const { XyChart, Metric, DataTable, PartitionChart, Heatmap, Gauge } = shim;
    const { TagCloud, LegacyMetric, Grid, Unsupported } = shim;
    expect([
      XyChart,
      Metric,
      DataTable,
      PartitionChart,
      Heatmap,
      Gauge,
      TagCloud,
      LegacyMetric,
      Grid,
      Unsupported,
    ]).toHaveLength(10);
  });

  it('rejects wrong props on <XyChart> and <Grid>', () => {
    // @ts-expect-error `mark` is not a valid `xyChart` prop value.
    expect(shim.XyChart({ mark: 'nonsense' })).toBeDefined();
    // @ts-expect-error `panels` must be an array of positioned panels.
    expect(shim.Grid({ panels: 'bad' })).toBeDefined();
    // @ts-expect-error `panels` is required.
    expect(shim.Grid({})).toBeDefined();
    expect(shim.Grid({ panels: [] })).toBeDefined();
    const [{ node: board }] = gridExamples as [(typeof gridExamples)[number]];
    expect(board.panels.length).toBeGreaterThan(0);
    expect(shim.Grid({ panels: board.panels })).toBeDefined();
  });

  it('authors a chart as an element', () => {
    const [{ node }] = xyChartExamples as [(typeof xyChartExamples)[number]];
    const { type: _type, ...props } = node;
    const { Composition, XyChart, toComposition } = shim;
    const { body } = toComposition(
      createElement(Composition, null, createElement(XyChart, props))
    );
    expect(body).toEqual([node]);
  });
});
