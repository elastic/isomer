/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Resolution } from '../../resolve';
import type { PortableFormat } from '../../schema';

import type { SceneLegendItem, XyMark } from './scene';
import type { XyChartNode } from './schema';

type Statistic = NonNullable<
  NonNullable<XyChartNode['legend']>['statistics']
>[number];

const STATISTIC_NAMES: Record<Statistic, string> = {
  min: 'Min',
  max: 'Max',
  avg: 'Average',
  median: 'Median',
  range: 'Range',
  last_value: 'Last value',
  last_non_null_value: 'Last non-null value',
  first_value: 'First value',
  first_non_null_value: 'First non-null value',
  difference: 'Difference',
  difference_percentage: 'Difference %',
  count: 'Count',
  total: 'Total',
  standard_deviation: 'Std deviation',
  variance: 'Variance',
  distinct_count: 'Distinct count',
  current_and_last_value: 'Current and last value',
};

/** Elastic Charts prints a difference percentage with one fraction digit. */
const DIFFERENCE_PERCENT_FORMAT: PortableFormat = {
  kind: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
};

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2) {
    return sorted[middle]!;
  }
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const sampleVariance = (values: number[]) => {
  if (values.length < 2) {
    return null;
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return (
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    (values.length - 1)
  );
};

/** The chart's first and last x position on a continuous x axis. */
export interface XExtent {
  readonly first: number;
  readonly last: number;
}

const statistic = (
  name: Statistic,
  marks: readonly XyMark[],
  extent: XExtent,
  resolution: Resolution,
  yColumn: string
): string => {
  const present = marks.flatMap(({ y }) => (y === null ? [] : [y]));
  // Elastic Charts' first and last non-null values also pass over 0.
  const counted = marks.filter(({ y }) => y !== null && y !== 0);
  const firstCounted = counted[0];
  const lastCounted = counted.at(-1);
  // A value past the largest double reads as missing.
  const finite = (number: number | null | undefined) =>
    typeof number === 'number' && Number.isFinite(number) ? number : null;
  const value = (number: number | null | undefined) =>
    resolution.valueText(yColumn, finite(number));
  const cellText = (mark: XyMark | undefined) =>
    mark === undefined
      ? value(null)
      : resolution.text(yColumn, mark.source.rows[0]!);
  const first = (x: number) => cellText(marks.find((mark) => mark.x === x));
  const last = (x: number) =>
    cellText(marks.filter((mark) => mark.x === x).at(-1));
  switch (name) {
    case 'min':
    case 'max': {
      const selected = marks.reduce<XyMark | undefined>(
        (best, mark) =>
          mark.y === null
            ? best
            : best === undefined ||
                (name === 'min' ? mark.y < best.y! : mark.y > best.y!)
              ? mark
              : best,
        undefined
      );
      return cellText(selected);
    }
    case 'avg':
      return value(
        present.length
          ? present.reduce((sum, y) => sum + y, 0) / present.length
          : null
      );
    case 'median':
      return value(present.length ? median(present) : null);
    case 'range':
      return value(
        present.length
          ? present.reduce((high, y) => Math.max(high, y)) -
              present.reduce((low, y) => Math.min(low, y))
          : null
      );
    case 'first_value':
      return first(extent.first);
    case 'last_value':
    case 'current_and_last_value':
      return last(extent.last);
    case 'first_non_null_value':
      return cellText(firstCounted);
    case 'last_non_null_value':
      return cellText(lastCounted);
    case 'difference':
      return value(
        firstCounted && lastCounted ? lastCounted.y! - firstCounted.y! : null
      );
    case 'difference_percentage':
      return resolution.formatAs(
        firstCounted && lastCounted
          ? finite((lastCounted.y! - firstCounted.y!) / lastCounted.y!)
          : null,
        DIFFERENCE_PERCENT_FORMAT
      );
    case 'count':
      return value(present.length);
    case 'total':
      return value(present.reduce((sum, y) => sum + y, 0));
    case 'standard_deviation': {
      const variance = sampleVariance(present);
      return value(variance === null ? null : Math.sqrt(variance));
    }
    case 'variance':
      return value(sampleVariance(present));
    case 'distinct_count':
      return value(new Set(present).size);
  }
};

/** Each named statistic over a series' marks; none without a continuous x axis. */
export const legendStatistics = (
  names: readonly Statistic[],
  marks: readonly XyMark[],
  extent: XExtent | undefined,
  resolution: Resolution,
  yColumn: string
): SceneLegendItem['statistics'] =>
  extent === undefined
    ? []
    : names.map((name) => ({
        name: STATISTIC_NAMES[name],
        value: statistic(name, marks, extent, resolution, yColumn),
      }));
