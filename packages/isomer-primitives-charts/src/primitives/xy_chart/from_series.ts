/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_EPOCH } from '../../coordinates';
import type { ChartGlyph } from '../../glyphs';
import { isoDateTimeEpoch } from '../../iso_date_time';
import type {
  Cell,
  ChartColumn,
  ColorValue,
  Loss,
  PortableFormat,
} from '../../schema';

import type { XyChartNode } from './schema';

/** A time or a category on the x axis. */
export type XyFromSeriesX = string | number;

/** One named series of `{ x, y }` points. */
export interface XyFromSeriesSeries {
  /** The series' name, its y column's label. */
  name: string;
  points: readonly { x: XyFromSeriesX; y: number | null }[];
  color?: ColorValue;
}

/** A point at `at`, or a range from `at` to `to`. */
export interface XyFromSeriesAnnotation {
  at: XyFromSeriesX;
  to?: XyFromSeriesX;
  label?: string;
  color?: ColorValue;
  /** A point's marker. A range has none. */
  icon?: ChartGlyph;
}

/** What {@link xyChartFromSeries} builds a node from. */
export interface XyFromSeriesOptions {
  /** At least one series; each is one y column, in this order. */
  series: readonly XyFromSeriesSeries[];
  /** `time` reads each x as a time, `category` as text. */
  axis: 'time' | 'category';
  /** Absent means `line`. */
  mark?: 'line' | 'area' | 'bar';
  /** For `bar` and `area` marks. Absent means unstacked. */
  stack?: 'stacked' | 'percentage';
  /** How every y value prints. Absent means the default for a number. */
  format?: PortableFormat;
  /** How the x column prints. Absent means the default for its type. */
  xFormat?: PortableFormat;
  /** The x column's label. Absent means `Time` on a time axis, else `Category`. */
  xLabel?: string;
  /** Marks on a time axis. */
  annotations?: readonly XyFromSeriesAnnotation[];
  title?: string;
  description?: string;
}

type DataLayer = Extract<XyChartNode['layers'][number], { kind: 'data' }>;
type AnnotationEvent = Extract<
  XyChartNode['layers'][number],
  { kind: 'annotations' }
>['events'][number];

const X_ID = 'x';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_LOCAL_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/**
 * Epoch milliseconds for epoch milliseconds or an ISO 8601 date or date-time,
 * read as UTC when it states no offset; `undefined` for anything else.
 */
const timeOf = (value: XyFromSeriesX): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Math.abs(value) <= MAX_EPOCH
      ? value
      : undefined;
  }
  const text = value.trim();
  if (ISO_DATE.test(text)) {
    return isoDateTimeEpoch(`${text}T00:00Z`);
  }
  return isoDateTimeEpoch(ISO_LOCAL_DATE_TIME.test(text) ? `${text}Z` : text);
};

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

interface Rows {
  rows: Cell[][];
  losses: Loss[];
}

/** One row per x value: the x cell, then each series' y, `null` where it has no point. */
const toRows = (series: readonly XyFromSeriesSeries[], time: boolean): Rows => {
  const byX = new Map<string | number, Cell[]>();
  const losses: Loss[] = [];
  series.forEach(({ points }, index) => {
    const column = index + 1;
    const seen = new Set<string | number>();
    let untimed = 0;
    let repeated = 0;
    let nonFinite = 0;
    for (const { x, y } of points) {
      const key = time ? timeOf(x) : String(x);
      if (key === undefined) {
        untimed++;
        continue;
      }
      if (seen.has(key)) {
        repeated++;
      }
      seen.add(key);
      const row = byX.get(key) ?? [key, ...series.map((): Cell => null)];
      if (y !== null && !Number.isFinite(y)) {
        nonFinite++;
      }
      row[column] = y !== null && Number.isFinite(y) ? y : null;
      byX.set(key, row);
    }
    const path = `series[${index}].points`;
    if (untimed > 0) {
      losses.push({
        path,
        kind: 'dropped',
        note: `${plural(untimed, 'point is', 'points are')} not at a time, so left out.`,
      });
    }
    if (repeated > 0) {
      losses.push({
        path,
        kind: 'dropped',
        note: `${plural(repeated, 'point repeats', 'points repeat')} an earlier x value; the last point at each x is kept.`,
      });
    }
    if (nonFinite > 0) {
      losses.push({
        path,
        kind: 'dropped',
        note: `${plural(nonFinite, 'y value is', 'y values are')} not a finite number, so missing.`,
      });
    }
  });
  const rows = [...byX.values()];
  if (time) {
    rows.sort(([a], [b]) => (a as number) - (b as number));
  }
  return { rows, losses };
};

/** The annotations as events, which mark times and so need a time axis. */
const toEvents = (
  annotations: readonly XyFromSeriesAnnotation[],
  time: boolean
): { events: AnnotationEvent[]; losses: Loss[] } => {
  if (!time) {
    return {
      events: [],
      losses:
        annotations.length > 0
          ? [
              {
                path: 'annotations',
                kind: 'dropped',
                note: `${plural(annotations.length, 'annotation marks a time', 'annotations mark times')}, and the x axis is not a time axis.`,
              },
            ]
          : [],
    };
  }
  const events: AnnotationEvent[] = [];
  const losses: Loss[] = [];
  annotations.forEach(({ at, to, label, color, icon }, index) => {
    const path = `annotations[${index}]`;
    const start = timeOf(at);
    if (start === undefined) {
      losses.push({
        path: `${path}.at`,
        kind: 'dropped',
        note: 'The annotation does not start at a time, so it is left out.',
      });
      return;
    }
    const end = to === undefined ? undefined : timeOf(to);
    const shared = {
      ...(label === undefined ? {} : { label }),
      ...(color === undefined ? {} : { color }),
    };
    if (end === undefined) {
      if (to !== undefined) {
        losses.push({
          path: `${path}.to`,
          kind: 'approximated',
          note: 'The range does not end at a time, so it is marked at its start.',
        });
      }
      events.push({
        kind: 'point',
        at: start,
        ...shared,
        ...(icon === undefined ? {} : { icon }),
      });
      return;
    }
    if (icon !== undefined) {
      losses.push({
        path: `${path}.icon`,
        kind: 'dropped',
        note: 'A range draws no marker.',
      });
    }
    events.push({
      kind: 'range',
      from: Math.min(start, end),
      to: Math.max(start, end),
      ...shared,
    });
  });
  return { events, losses };
};

/**
 * An `xyChart` node from named series of `{ x, y }` points: one row per x
 * value and one y column per series, with the annotations as events and a
 * `losses` entry for each thing it leaves out or approximates.
 *
 * On a `time` axis each x is epoch milliseconds or an ISO 8601 date or
 * date-time, read as UTC when it states no offset, and rows are sorted by
 * time; when no x is a time, the axis falls back to categories. On a
 * `category` axis rows keep the order their x values first appear in.
 *
 * Throws a `RangeError` when `series` is empty, since a chart needs a y column.
 */
export const xyChartFromSeries = ({
  series,
  axis,
  mark = 'line',
  stack,
  format,
  xFormat,
  xLabel,
  annotations = [],
  title,
  description,
}: XyFromSeriesOptions): XyChartNode => {
  if (series.length === 0) {
    throw new RangeError('xyChartFromSeries needs at least one series.');
  }
  const points = series.flatMap((each) => each.points);
  const time =
    axis === 'time' &&
    (points.length === 0 || points.some(({ x }) => timeOf(x) !== undefined));
  const axisLosses: Loss[] =
    axis === 'time' && !time
      ? [
          {
            path: 'axis',
            kind: 'approximated',
            note: 'No x value is a time, so the x axis draws categories.',
          },
        ]
      : [];
  const { rows, losses: rowLosses } = toRows(series, time);
  const { events, losses: eventLosses } = toEvents(annotations, time);
  const stackLosses: Loss[] =
    stack !== undefined && mark === 'line'
      ? [
          {
            path: 'stack',
            kind: 'dropped',
            note: 'Only `bar` and `area` marks stack, so the lines are unstacked.',
          },
        ]
      : [];

  const xColumn: ChartColumn = {
    id: X_ID,
    label: xLabel ?? (time ? 'Time' : 'Category'),
    type: time ? 'date' : 'string',
    role: 'dimension',
    ...(xFormat === undefined ? {} : { format: xFormat }),
  };
  const yColumns = series.map(({ name }, index): ChartColumn => ({
    id: `series${index}`,
    label: name,
    type: 'number',
    role: 'metric',
    ...(format === undefined ? {} : { format }),
  }));
  const layer: DataLayer = {
    kind: 'data',
    mark,
    ...(stack !== undefined && mark !== 'line' ? { stack } : {}),
    x: X_ID,
    y: series.map(({ color }, index) => ({
      column: `series${index}`,
      ...(color === undefined ? {} : { color }),
    })),
  };
  const losses = [...axisLosses, ...stackLosses, ...rowLosses, ...eventLosses];

  return {
    type: 'xyChart',
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    data: { columns: [xColumn, ...yColumns], rows },
    layers: [
      layer,
      ...(events.length > 0 ? [{ kind: 'annotations' as const, events }] : []),
    ],
    axes: { x: { scale: time ? 'temporal' : 'ordinal' } },
    ...(losses.length > 0 ? { losses } : {}),
  };
};
