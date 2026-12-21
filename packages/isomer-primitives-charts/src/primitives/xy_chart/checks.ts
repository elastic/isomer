/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@elastic/isomer-sdk/schema';

import { continuousScaleOf, coordinateOf } from '../../coordinates';
import { isoDateTimeEpoch } from '../../iso_date_time';
import {
  type Cell,
  cellMatchesColumn,
  checkColumnReferences,
  checkInteractions,
  COLUMN_REF_RULE,
  type ColumnReference,
  crossSuperRefine,
  INTERACTION_RULES,
} from '../../schema';

import type { XyChartInput } from './schema';

/** The cross-field rules the xy chart schema states in its description, one sentence each. */
export const XY_RULES = {
  yType: 'A `y` column is a `number` column.',
  sharedX:
    'Every data layer uses the same x column; absent means every row draws at one x position.',
  xCoordinate:
    'On a continuous x scale, stated or inferred from the x column type, each non-missing x cell is a finite number for `linear`, or epoch milliseconds or an ISO 8601 date-time with a UTC offset for `temporal`.',
  singleValued: 'The `x`, `y` and `splitBy` columns are not `multivalue`.',
  dateEncoding:
    'A `date` column holds one encoding: every non-missing value is epoch milliseconds, or every one is an ISO 8601 date-time.',
  rows: "A layer's `rows` is a `[start, end)` range within `data.rows`, with `start` at most `end`.",
  stack: 'Only `bar` and `area` layers stack.',
  stackMode:
    'Stacked layers with series on one axis share one `stack` mode: every stacked series on an axis stacks together, as Lens stacks them.',
  uniqueY: 'A layer lists each `y` column once.',
  uniqueStatistics: 'Each `legend.statistics` entry appears once.',
  drawnValues:
    'The data layers draw at most twice the values `data` holds: summed over data layers, `y` entries times the rows each reads is at most 2 × `data.columns` × `data.rows`, so one column can draw as bars and a line.',
  dataLayer: 'At least one layer is a `data` layer.',
  rangeOrder: "An annotation range's `from` is not after its `to`.",
  time: 'A time written as a string is an ISO 8601 date-time with a UTC offset, such as `2026-11-03T00:30:00Z`, as a `date` cell is.',
  customDomain:
    'A `custom` axis domain has `min` below `max`, and on a `log` y axis each bound above zero. A y axis states `min`, `max` or both; an x axis states both.',
} as const;

const toTime = (value: number | string): number =>
  typeof value === 'number' ? value : (isoDateTimeEpoch(value) ?? Number.NaN);

type XyLayer = XyChartInput['layers'][number];
type DataLayer = Extract<XyLayer, { kind: 'data' }>;
type Issues = z.core.$RefinementCtx<XyChartInput>;

const checkAnnotationRanges = (
  layer: Extract<XyLayer, { kind: 'annotations' }>,
  layerIndex: number,
  context: Issues
) => {
  layer.events.forEach((event, eventIndex) => {
    if (event.kind === 'range' && toTime(event.from) > toTime(event.to)) {
      context.addIssue({
        code: 'custom',
        path: ['layers', layerIndex, 'events', eventIndex],
        message: XY_RULES.rangeOrder,
      });
    }
  });
};

const checkCustomDomains = (axes: XyChartInput['axes'], context: Issues) => {
  for (const [id, axis] of Object.entries(axes ?? {})) {
    const domain = axis?.domain;
    const log = axis !== undefined && 'scale' in axis && axis.scale === 'log';
    if (domain?.kind !== 'custom') {
      continue;
    }
    const { min, max } = domain;
    if (
      (min === undefined && max === undefined) ||
      (min !== undefined && max !== undefined && min >= max) ||
      (log && [min, max].some((bound) => bound !== undefined && bound <= 0))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['axes', id, 'domain'],
        message: XY_RULES.customDomain,
      });
    }
  }
};

const dataLayerReferences = (
  layer: DataLayer,
  layerIndex: number
): ColumnReference[] => {
  const base = ['layers', layerIndex];
  return [
    ...(layer.x === undefined
      ? []
      : [{ path: [...base, 'x'], id: layer.x, single: true }]),
    ...(layer.splitBy === undefined
      ? []
      : [{ path: [...base, 'splitBy'], id: layer.splitBy, single: true }]),
    ...layer.y.map(({ column }, yIndex) => ({
      path: [...base, 'y', yIndex, 'column'],
      id: column,
      types: ['number'] as const,
      single: true,
    })),
  ];
};

const checkDataLayer = (
  layer: DataLayer,
  layerIndex: number,
  rowCount: number,
  context: Issues
) => {
  if (layer.stack && layer.mark === 'line') {
    context.addIssue({
      code: 'custom',
      path: ['layers', layerIndex, 'stack'],
      message: XY_RULES.stack,
    });
  }
  if (layer.rows) {
    const [start, end] = layer.rows;
    if (start > end || end > rowCount) {
      context.addIssue({
        code: 'custom',
        path: ['layers', layerIndex, 'rows'],
        message: `${XY_RULES.rows} \`data\` has ${rowCount} rows.`,
      });
    }
  }
};

const checkUniqueY = (
  { y }: DataLayer,
  layerIndex: number,
  context: Issues
) => {
  const seen = new Set<string>();
  y.forEach(({ column }, yIndex) => {
    if (seen.has(column)) {
      context.addIssue({
        code: 'custom',
        path: ['layers', layerIndex, 'y', yIndex],
        message: `${XY_RULES.uniqueY} "${column}" repeats.`,
      });
    }
    seen.add(column);
  });
};

const checkUniqueStatistics = (
  legend: XyChartInput['legend'],
  context: Issues
) => {
  const seen = new Set<string>();
  legend?.statistics?.forEach((statistic, index) => {
    if (seen.has(statistic)) {
      context.addIssue({
        code: 'custom',
        path: ['legend', 'statistics', index],
        message: `${XY_RULES.uniqueStatistics} "${statistic}" repeats.`,
      });
    }
    seen.add(statistic);
  });
};

const checkStackModes = (layers: readonly XyLayer[], context: Issues) => {
  const modes = new Map<string, string>();
  layers.forEach((layer, index) => {
    if (layer.kind !== 'data' || layer.stack === undefined) {
      return;
    }
    const { stack } = layer;
    const axes = new Set(layer.y.map(({ axis }) => axis ?? 'y'));
    if ([...axes].some((axis) => (modes.get(axis) ?? stack) !== stack)) {
      context.addIssue({
        code: 'custom',
        path: ['layers', index, 'stack'],
        message: XY_RULES.stackMode,
      });
    }
    for (const axis of axes) {
      if (!modes.has(axis)) {
        modes.set(axis, stack);
      }
    }
  });
};

const checkDrawnValues = ({ data, layers }: XyChartInput, context: Issues) => {
  const rowCount = data.rows.length;
  const cells = data.columns.length * rowCount;
  const drawn = layers.reduce((sum, layer) => {
    if (layer.kind !== 'data') {
      return sum;
    }
    const [start, end] = layer.rows ?? [0, rowCount];
    return sum + layer.y.length * Math.max(0, Math.min(end, rowCount) - start);
  }, 0);
  if (drawn > 2 * cells) {
    context.addIssue({
      code: 'custom',
      path: ['layers'],
      message: `${XY_RULES.drawnValues} The layers draw ${drawn} and \`data\` holds ${cells}.`,
    });
  }
};

const checkSharedX = (layers: readonly XyLayer[], context: Issues) => {
  const first = layers.find(
    (layer): layer is DataLayer => layer.kind === 'data'
  );
  layers.forEach((layer, index) => {
    if (layer.kind === 'data' && layer.x !== first?.x) {
      context.addIssue({
        code: 'custom',
        path: ['layers', index, 'x'],
        message: XY_RULES.sharedX,
      });
    }
  });
};

const checkXCoordinates = (node: XyChartInput, context: Issues) => {
  const dataLayers = node.layers.filter(
    (layer): layer is DataLayer => layer.kind === 'data'
  );
  const x = dataLayers[0]?.x;
  const column = node.data.columns.findIndex(({ id }) => id === x);
  const xColumn = node.data.columns[column];
  if (xColumn === undefined) {
    return;
  }
  const { type } = xColumn;
  const scale = node.axes?.x?.scale ?? continuousScaleOf(type);
  if (scale !== 'linear' && scale !== 'temporal') {
    return;
  }
  // On the scale its column type implies, a mistyped cell is `DATA_RULES.cellType`'s to report.
  const reportedByCellType = (value: Cell) =>
    scale === continuousScaleOf(type) && !cellMatchesColumn(xColumn, value);
  const drawn = (row: number) =>
    dataLayers.some(({ rows }) => {
      const [start, end] = rows ?? [0, node.data.rows.length];
      return row >= start && row < end;
    });
  node.data.rows.forEach((cells, row) => {
    const value = cells[column];
    if (
      drawn(row) &&
      value !== null &&
      value !== undefined &&
      !Array.isArray(value) &&
      !reportedByCellType(value) &&
      coordinateOf(value, scale) === undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['data', 'rows', row, column],
        message: XY_RULES.xCoordinate,
      });
    }
  });
};

const checkDateEncodings = ({ data }: XyChartInput, context: Issues) => {
  data.columns.forEach(({ type }, column) => {
    if (type !== 'date') {
      return;
    }
    let encoding: string | undefined;
    data.rows.forEach((cells, row) => {
      for (const value of [cells[column]].flat()) {
        if (typeof value !== 'number' && typeof value !== 'string') {
          continue;
        }
        encoding ??= typeof value;
        if (typeof value !== encoding) {
          context.addIssue({
            code: 'custom',
            path: ['data', 'rows', row, column],
            message: XY_RULES.dateEncoding,
          });
          return;
        }
      }
    });
  });
};

export const checkXyChart = crossSuperRefine<XyChartInput>(
  (node, context) => {
    checkSharedX(node.layers, context);
    checkStackModes(node.layers, context);
    checkDrawnValues(node, context);
    checkUniqueStatistics(node.legend, context);
    checkCustomDomains(node.axes, context);
    const references: ColumnReference[] = [];
    const brushColumns: string[] = [];
    let dataLayers = 0;
    node.layers.forEach((layer, index) => {
      if (layer.kind === 'annotations') {
        checkAnnotationRanges(layer, index, context);
      } else if (layer.kind === 'data') {
        dataLayers += 1;
        if (layer.x !== undefined) {
          brushColumns.push(layer.x);
        }
        references.push(...dataLayerReferences(layer, index));
        checkUniqueY(layer, index, context);
        checkDataLayer(layer, index, node.data.rows.length, context);
      }
    });
    if (dataLayers === 0) {
      context.addIssue({
        code: 'custom',
        path: ['layers'],
        message: XY_RULES.dataLayer,
      });
    }
    checkColumnReferences(node.data, references, context, {
      missing: COLUMN_REF_RULE,
      type: XY_RULES.yType,
      single: XY_RULES.singleValued,
    });
    checkXCoordinates(node, context);
    checkDateEncodings(node, context);
    checkInteractions(node, context, { brushColumns });
  },
  [
    COLUMN_REF_RULE,
    XY_RULES.yType,
    XY_RULES.sharedX,
    XY_RULES.xCoordinate,
    XY_RULES.singleValued,
    XY_RULES.dateEncoding,
    XY_RULES.rows,
    XY_RULES.stack,
    XY_RULES.stackMode,
    XY_RULES.uniqueY,
    XY_RULES.uniqueStatistics,
    XY_RULES.drawnValues,
    XY_RULES.dataLayer,
    XY_RULES.rangeOrder,
    XY_RULES.customDomain,
    INTERACTION_RULES.brushColumn,
    INTERACTION_RULES.emphasisRows,
  ]
);
