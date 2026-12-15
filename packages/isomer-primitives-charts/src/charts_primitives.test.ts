/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildJsxShim } from '@elastic/isomer-sdk/author';
import { describe, expect, it } from 'vitest';

import { chartsPack, chartsPrimitives } from './pack';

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

  it('rejects a wrong prop on <XyChart>', () => {
    // @ts-expect-error `mark` is not a valid `xyChart` prop value.
    expect(shim.XyChart({ mark: 'nonsense' })).toBeDefined();
  });
});
