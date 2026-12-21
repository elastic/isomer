/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cell } from '../../schema/data';
import { resolveChart } from '../resolve_chart';

import type { XyScene } from './scene';
import type { XyChartNode } from './schema';

type Columns = XyChartNode['data']['columns'];

export const timeColumns: Columns = [
  { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
  { id: 'y', label: 'Y', type: 'number', role: 'metric' },
];

export const categoryColumns: Columns = [
  { id: 'x', label: 'X', type: 'string', role: 'dimension' },
  { id: 'y', label: 'Y', type: 'number', role: 'metric' },
];

export const seriesIn = (scene: XyScene) =>
  scene.layers.flatMap((layer) =>
    layer.kind === 'series' ? [layer.series] : []
  );
export const xy = (changes: Partial<XyChartNode> = {}): XyChartNode => ({
  type: 'xyChart',
  data: {
    columns: [
      { id: 'x', label: 'X', type: 'number', role: 'metric' },
      { id: 'y', label: 'Y', type: 'number', role: 'metric' },
    ],
    rows: [
      [0, 2],
      [1, 4],
      [2, 6],
    ],
  },
  layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'y' }] }],
  ...changes,
});
/** {@link xy} over its own columns with other `rows`. */
export const xyRows = (
  rows: Cell[][],
  changes: Partial<XyChartNode> = {}
): XyChartNode => xy({ data: { ...xy().data, rows }, ...changes });
export const resolve = (node: XyChartNode) =>
  resolveChart(node, { scheme: 'light', size: { width: 480, height: 240 } });
export const splitBars = (rows: Cell[][]): XyChartNode => ({
  type: 'xyChart',
  data: {
    columns: [
      { id: 'x', label: 'X', type: 'string', role: 'dimension' },
      { id: 's', label: 'Split', type: 'string', role: 'dimension' },
      { id: 'y', label: 'Y', type: 'number', role: 'metric' },
    ],
    rows,
  },
  layers: [
    {
      kind: 'data',
      mark: 'bar',
      x: 'x',
      splitBy: 's',
      y: [{ column: 'y' }],
      stack: 'stacked',
    },
  ],
  interactions: { select: ['category'] },
});
