/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { resolveChart } from '../primitives/resolve_chart';
import type { XyChartNode } from '../primitives/xy_chart/schema';

import { categoryLabels } from './slack_axis_labels';
import {
  axisConfigOf,
  categoriesOf,
  charts,
  DAY_AND_TIME,
  FIVE_MINUTES,
  HOUR,
  runtime,
  T0,
  timeSeries,
} from './slack_chart.fixtures';

const labelsIn = (
  locale: string,
  epochs: readonly number[],
  timeZoneName?: 'short'
) => {
  const node: XyChartNode = {
    type: 'xyChart',
    data: {
      columns: [
        {
          id: 'x',
          label: 'Time',
          type: 'date',
          role: 'dimension',
          format: {
            kind: 'date',
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: 'UTC',
            ...(timeZoneName ? { timeZoneName } : {}),
          },
        },
        { id: 'v', label: 'Requests', type: 'number', role: 'metric' },
      ],
      rows: epochs.map((epoch, index) => [epoch, index]),
    },
    layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'v' }] }],
  };
  return categoryLabels(resolveChart(node, { scheme: 'light', locale }));
};

describe('the date time labels leave out, in other calendars', () => {
  it('names the year a calendar names by another part', () => {
    const t0 = Date.UTC(2026, 10, 3, 14);
    expect(labelsIn('zh-CN-u-ca-chinese', [t0, t0 + 300_000])).toEqual({
      labels: ['14:00', '14:05'],
      shared: '2026年九月25',
    });
  });

  it('states a shared zone name with the date, in the locale’s form', () => {
    const t0 = Date.UTC(2026, 10, 3, 14);
    expect(labelsIn('zh-CN-u-ca-chinese', [t0, t0 + 300_000], 'short')).toEqual(
      { labels: ['14:00', '14:05'], shared: '2026年九月25 UTC' }
    );
  });

  it('states no year that changes in the calendar, though not in the Gregorian', () => {
    // The Japanese era changed from Heisei to Reiwa on 1 May 2019.
    const apr30 = Date.UTC(2019, 3, 30);
    expect(labelsIn('en-u-ca-japanese', [apr30, apr30 + 86_400_000])).toEqual({
      labels: ['Apr 30', 'May 1'],
    });
  });
});

describe('time labels on Slack', () => {
  it('drops the fields and zone name every category shares, though the format’s labels fit, and states them once', () => {
    const node = timeSeries(
      Array.from({ length: 5 }, (_, index) => T0 + index * FIVE_MINUTES),
      DAY_AND_TIME
    );
    expect(axisConfigOf(node)).toEqual({
      categories: ['14:00', '14:05', '14:10', '14:15', '14:20'],
      x_label: 'Nov 3, UTC',
    });
    expect(
      axisConfigOf({ ...node, axes: { x: { title: 'Time' } } })?.x_label
    ).toBe('Time (Nov 3, UTC)');
  });

  it('keeps the zone name on each label where stating it would pass Slack’s 50 characters', () => {
    const node = timeSeries(
      Array.from({ length: 2 }, (_, index) => T0 + index * FIVE_MINUTES),
      DAY_AND_TIME
    );
    expect(
      axisConfigOf({
        ...node,
        axes: { x: { title: 'Checkout requests per minute, by region' } },
      })
    ).toEqual({
      categories: ['14:00 UTC', '14:05 UTC'],
      x_label: 'Checkout requests per minute, by region (Nov 3)',
    });
  });

  it('keeps the zone name on each label where it changes, as at a daylight saving change', () => {
    // 1 November 2026, 06:00 UTC is 01:00 in New York on standard time, after 01:00 on daylight time.
    const node = timeSeries(
      [4, 5, 6, 7].map((hour) => Date.UTC(2026, 10, 1, hour)),
      { ...DAY_AND_TIME, timeZone: 'America/New_York' }
    );
    expect(axisConfigOf(node)).toEqual({
      categories: ['00:00 EDT', '01:00 EDT', '01:00 EST', '02:00 EST'],
      x_label: 'Nov 1',
    });
  });

  it('keeps the zone name on display strings', () => {
    const node = timeSeries(
      Array.from({ length: 2 }, (_, index) => T0 + index * FIVE_MINUTES),
      DAY_AND_TIME
    );
    node.data.display = {
      x: [
        'Tuesday, November 3 at 14:00 UTC',
        'Tuesday, November 3 at 14:05 UTC',
      ],
    };
    expect(axisConfigOf(node)).toEqual({
      categories: ['14:00 UTC', '14:05 UTC'],
    });
  });

  it('keeps a format that prints only the time', () => {
    const node = timeSeries(
      Array.from({ length: 3 }, (_, index) => T0 + index * FIVE_MINUTES),
      {
        kind: 'date',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'UTC',
      }
    );
    expect(axisConfigOf(node)).toEqual({
      categories: ['14:00', '14:05', '14:10'],
    });
  });

  it('keeps the month and day across two days', () => {
    const node = timeSeries(
      [22, 23, 24, 25].map((hour) => Date.UTC(2026, 10, 3, hour)),
      DAY_AND_TIME
    );
    expect(axisConfigOf(node)).toEqual({
      categories: [
        'Nov 3, 22:00',
        'Nov 3, 23:00',
        'Nov 4, 00:00',
        'Nov 4, 01:00',
      ],
      x_label: 'UTC',
    });
    expect(
      axisConfigOf({ ...node, axes: { x: { title: 'Time' } } })?.x_label
    ).toBe('Time (UTC)');
  });

  it('keeps labels that fit and would lose no field they print', () => {
    const years = [Date.UTC(2024, 0, 1), Date.UTC(2025, 0, 1)];
    expect(
      axisConfigOf(
        timeSeries(years, { kind: 'date', year: 'numeric', timeZone: 'UTC' })
      )
    ).toEqual({ categories: ['2024', '2025'] });
    const months = [Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)];
    expect(
      axisConfigOf(
        timeSeries(months, { kind: 'date', month: 'short', timeZone: 'UTC' })
      )
    ).toEqual({ categories: ['Nov', 'Dec'] });
    const hours = [T0, T0 + HOUR];
    expect(
      axisConfigOf(
        timeSeries(hours, {
          kind: 'date',
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'UTC',
        })
      )
    ).toEqual({ categories: ['2:00 PM', '3:00 PM'] });
  });

  it('keeps fractional seconds that differ', () => {
    const node = timeSeries([T0 + 100, T0 + 1_200, T0 + 2_300], {
      kind: 'date',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
      hour12: false,
      timeZone: 'UTC',
    });
    expect(axisConfigOf(node)).toEqual({
      categories: ['14:00:00.100', '14:00:01.200', '14:00:02.300'],
    });
  });

  it('states once the zone a time style prints', () => {
    const node = timeSeries([T0, T0 + FIVE_MINUTES], {
      kind: 'date',
      timeStyle: 'long',
      hour12: false,
      timeZone: 'UTC',
    });
    expect(axisConfigOf(node)).toEqual({
      categories: ['14:00', '14:05'],
      x_label: 'UTC',
    });
  });

  it('keeps display strings that fit', () => {
    const node = timeSeries([T0, T0 + FIVE_MINUTES], DAY_AND_TIME);
    node.data.display = { x: ['Nov 3 at 14:00', 'Nov 3 at 14:05'] };
    expect(axisConfigOf(node)).toEqual({
      categories: ['Nov 3 at 14:00', 'Nov 3 at 14:05'],
    });
  });

  it('labels times within a day by hour and minute, in the column’s time zone and clock', () => {
    const node = timeSeries(
      Array.from({ length: 4 }, (_, index) => T0 + index * FIVE_MINUTES),
      { kind: 'date', timeZone: 'Asia/Kolkata', hour12: false }
    );
    expect(axisConfigOf(node)).toEqual({
      categories: ['19:30', '19:35', '19:40', '19:45'],
      x_label: 'Nov 3, 2026',
    });
  });

  it('labels times across days by day, hour and minute, on the locale’s clock', () => {
    const node = timeSeries(
      Array.from({ length: 4 }, (_, index) => T0 + index * 12 * HOUR)
    );
    expect(categoriesOf(node)).toEqual([
      'Nov 3, 02:00 PM',
      'Nov 4, 02:00 AM',
      'Nov 4, 02:00 PM',
      'Nov 5, 02:00 AM',
    ]);
  });

  it('labels midnights by day, and adds the year across years', () => {
    const day = 24 * HOUR;
    const dec30 = Date.UTC(2026, 11, 30);
    expect(
      axisConfigOf(
        timeSeries(Array.from({ length: 2 }, (_, index) => dec30 + index * day))
      )
    ).toEqual({ categories: ['Dec 30', 'Dec 31'], x_label: '2026' });
    expect(
      axisConfigOf(
        timeSeries(Array.from({ length: 3 }, (_, index) => dec30 + index * day))
      )
    ).toEqual({ categories: ['Dec 30, 2026', 'Dec 31, 2026', 'Jan 1, 2027'] });
  });

  it('states the format’s time zone name with the date', () => {
    const node = timeSeries(
      Array.from({ length: 2 }, (_, index) => T0 + index * FIVE_MINUTES),
      {
        kind: 'date',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Kolkata',
        timeZoneName: 'short',
      }
    );
    expect(axisConfigOf(node)).toEqual({
      categories: ['19:30', '19:35'],
      x_label: 'Nov 3, GMT+5:30',
    });
  });

  it('drops the seconds every category shares', () => {
    const node = timeSeries([T0, T0 + HOUR], {
      kind: 'date',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'UTC',
    });
    expect(categoriesOf(node)).toEqual(['02:00 PM', '03:00 PM']);
  });

  it('draws as its table when every short label repeats one, as an hour does when clocks go back', () => {
    // 1 November 2026, 05:00 UTC is 01:00 in New York on daylight time, and 06:00 UTC is 01:00 again on standard time.
    const node = timeSeries(
      [4, 5, 6, 7].map((hour) => Date.UTC(2026, 10, 1, hour)),
      { kind: 'date', timeZone: 'America/New_York' }
    );
    expect(categoriesOf(node)).toBeUndefined();
  });
});

describe('the y axis title on Slack, which draws values unformatted', () => {
  const chartOf = (
    format: XyChartNode['data']['columns'][number]['format'],
    title?: string
  ) => {
    const base = timeSeries([T0, T0 + HOUR], {
      kind: 'date',
      hour: '2-digit',
      minute: '2-digit',
    });
    const [x, metric] = base.data.columns;
    const node: XyChartNode = {
      ...base,
      data: {
        ...base.data,
        columns: [x!, { ...metric!, format }],
        rows: [
          [T0, 0.07],
          [T0 + HOUR, 1536],
        ],
      },
      ...(title === undefined ? {} : { axes: { y: { title } } }),
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    const [block] = charts(node) as {
      chart?: {
        series: { data: { value: number }[] }[];
        axis_config: { y_label?: string };
      };
    }[];
    return {
      yLabel: block?.chart?.axis_config.y_label,
      values: block?.chart?.series[0]?.data.map(({ value }) => value),
    };
  };

  it('gains the unit of the y column’s format', () => {
    expect(
      chartOf({ kind: 'duration', input: 'milliseconds' }, 'Latency').yLabel
    ).toBe('Latency (ms)');
    expect(chartOf({ kind: 'bytes' }, 'Memory').yLabel).toBe('Memory (bytes)');
    expect(chartOf({ kind: 'bits' }, 'Throughput').yLabel).toBe(
      'Throughput (bits)'
    );
    expect(chartOf({ kind: 'number', suffix: ' req/s' }, 'Load').yLabel).toBe(
      'Load (req/s)'
    );
  });

  it('is the unit alone without a title, and the title alone without a unit', () => {
    expect(chartOf({ kind: 'duration', input: 'seconds' }).yLabel).toBe('sec');
    expect(chartOf({ kind: 'number' }, 'Count').yLabel).toBe('Count');
    expect(chartOf({ kind: 'number' }).yLabel).toBeUndefined();
  });

  it('keeps a title that already names its unit, as a word', () => {
    expect(
      chartOf({ kind: 'duration', input: 'milliseconds' }, 'Latency, ms').yLabel
    ).toBe('Latency, ms');
    expect(chartOf({ kind: 'bytes' }, 'Bytes sent').yLabel).toBe('Bytes sent');
    expect(
      chartOf({ kind: 'duration', input: 'milliseconds' }, 'Items').yLabel
    ).toBe('Items (ms)');
  });

  it('keeps a title the unit would push past 50 characters', () => {
    const title = 'A'.repeat(47);
    expect(chartOf({ kind: 'percent', fractional: false }, title).yLabel).toBe(
      title
    );
  });

  it('draws a fractional percent as hundredths, so 0.07 is 7%', () => {
    expect(chartOf({ kind: 'percent' }, 'Error rate')).toEqual({
      yLabel: 'Error rate (%)',
      values: [7, 153600],
    });
    expect(
      chartOf({ kind: 'percent', fractional: false }, 'Error rate')
    ).toEqual({ yLabel: 'Error rate (%)', values: [0.07, 1536] });
  });
});
