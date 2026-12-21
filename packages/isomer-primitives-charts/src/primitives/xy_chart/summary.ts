/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { andList, GRID_TOLERANCE, toNumber } from '../../resolve';

import type { ResolvedSeries, XyContext } from './resolve';
import type { XyCategory } from './scene';

/** The sentence a summary reads: the y columns, by the x and split columns, and the range of visible values. */
export const summarize = (
  { resolution, x, yEntries, hidden }: XyContext,
  resolved: readonly ResolvedSeries[]
): string => {
  const allYs = resolved.flatMap(({ draft: { yColumn, axis }, series }) =>
    hidden.has(series.key)
      ? []
      : series.source.rows.flatMap((row) => {
          const value = toNumber(resolution.cell(yColumn, row));
          return value === undefined
            ? []
            : [{ value, column: yColumn, axis, row }];
        })
  );
  // The summary names a y entry with a visible series, or with none at all.
  const visible = new Map<string, boolean>();
  for (const { draft } of resolved) {
    const entry = `${draft.layerIndex}:${draft.yIndex}`;
    visible.set(entry, visible.get(entry) || !hidden.has(draft.key));
  }
  const shown = yEntries.filter(
    ({ layerIndex, yIndex }) => visible.get(`${layerIndex}:${yIndex}`) ?? true
  );
  const named = shown.length ? shown : yEntries;
  const yLabels = [
    ...new Set(named.map(({ column }) => resolution.column(column).label)),
  ];
  const splitLabels = [
    ...new Set(
      named.flatMap(({ layer }) =>
        layer.splitBy === undefined
          ? []
          : [resolution.column(layer.splitBy).label]
      )
    ),
  ];
  const dimensions = [...(x.column ? [x.column.label] : []), ...splitLabels];
  const lowest = allYs.reduce<(typeof allYs)[number] | undefined>(
    (best, entry) =>
      best === undefined || entry.value < best.value ? entry : best,
    undefined
  );
  const highest = allYs.reduce<(typeof allYs)[number] | undefined>(
    (best, entry) =>
      best === undefined || entry.value > best.value ? entry : best,
    undefined
  );
  // Values on two axes, or printed differently, are not on one scale.
  const oneScale =
    new Set(
      allYs.map(
        ({ column, axis }) =>
          `${axis}:${JSON.stringify(resolution.format(column))}`
      )
    ).size <= 1;
  const range =
    !lowest || !highest
      ? ', with no data'
      : oneScale
        ? `, from ${resolution.text(lowest.column, lowest.row)} to ${resolution.text(highest.column, highest.row)}`
        : '';
  return `${andList(yLabels)}${
    dimensions.length ? ` by ${andList(dimensions)}` : ''
  }${range}.`;
};

/** The interval buckets between the first and last category that no row reaches; see `XyScene.missingCategories`. */
export const missingCategoriesOf = (
  { resolution, x }: XyContext,
  categories: readonly XyCategory[]
): XyCategory[] | undefined => {
  const { interval, format } = x;
  if (x.scale === 'ordinal' || interval === undefined || interval <= 0) {
    return undefined;
  }
  const steps = categories.map(
    ({ x: at }) => (Number(at) - Number(categories[0]!.x)) / interval
  );
  const last = Math.round(steps.at(-1) ?? 0);
  const missing = last + 1 - categories.length;
  if (
    missing <= 0 ||
    missing > categories.length ||
    steps.some((step) => Math.abs(step - Math.round(step)) > GRID_TOLERANCE) ||
    // A bucket with no row has no `display` string or cell to print, only its x.
    categories.some(
      ({ x: at, label }) => resolution.formatAs(at, format) !== label
    )
  ) {
    return undefined;
  }
  const taken = new Set(steps.map((step) => Math.round(step)));
  const first = Number(categories[0]!.x);
  return Array.from({ length: last + 1 }, (_, step) => step)
    .filter((step) => !taken.has(step))
    .map((step) => {
      const at = first + step * interval;
      return { x: at, label: resolution.formatAs(at, format) };
    });
};
