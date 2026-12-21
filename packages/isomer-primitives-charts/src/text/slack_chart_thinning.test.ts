/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import type { XyChartNode } from '../primitives/xy_chart/schema';

import {
  charts,
  runtime,
  SERIES,
  slackOf,
  T0,
  timeSeries,
} from './slack_chart.fixtures';

describe('a chart past Slack’s 20 categories', () => {
  const minutes = (count: number, slack?: XyChartNode['slack']) => {
    const node: XyChartNode = {
      ...timeSeries(
        Array.from({ length: count }, (_, index) => T0 + index * 60_000),
        { kind: 'date', hour: '2-digit', minute: '2-digit', hour12: false }
      ),
      ...(slack ? { slack } : {}),
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    const [block] = charts(node) as {
      chart?: {
        series: { data: { label: string; value: number }[] }[];
        axis_config: { categories: string[] };
      };
    }[];
    return block?.chart;
  };

  it('draws as its table unless it opts into thinning', () => {
    expect(minutes(21)).toBeUndefined();
    expect(minutes(21, { thin: false })).toBeUndefined();
  });

  it('keeps every nth category counted back from the last, with its value', () => {
    const chart = minutes(46, { thin: true });
    const kept = Array.from({ length: 16 }, (_, index) => index * 3);
    expect(chart?.axis_config.categories).toEqual(
      kept.map((index) => `14:${String(index).padStart(2, '0')}`)
    );
    expect(chart?.series[0]?.data.map(({ value }) => value)).toEqual(kept);
  });

  it('keeps the first category when the count allows it', () => {
    const chart = minutes(21, { thin: true });
    expect(chart?.axis_config.categories).toHaveLength(11);
    expect(chart?.axis_config.categories.at(0)).toBe('14:00');
    expect(chart?.axis_config.categories.at(-1)).toBe('14:20');
  });

  it('needs no value at a category it leaves out', () => {
    const node: XyChartNode = {
      ...timeSeries(
        Array.from({ length: 21 }, (_, index) => T0 + index * 60_000),
        { kind: 'date', hour: '2-digit', minute: '2-digit', hour12: false }
      ),
      slack: { thin: true },
    };
    const withGapAt = (gap: number): XyChartNode => ({
      ...node,
      data: {
        ...node.data,
        rows: node.data.rows.map(([x, v], index) => [
          x!,
          index === gap ? null : v!,
        ]),
      },
    });
    expect(charts(withGapAt(1))).toHaveLength(1);
    expect(charts(withGapAt(2))).toEqual([]);
  });

  it('leaves an ordinal axis whole, since its categories are not samples', () => {
    const node: XyChartNode = {
      type: 'xyChart',
      title: 'Hosts',
      data: {
        columns: [
          { id: 'x', label: 'Host', type: 'string', role: 'dimension' },
          { id: 'v', label: 'Load', type: 'number', role: 'metric' },
        ],
        rows: Array.from({ length: 21 }, (_, index) => [`h${index}`, index]),
      },
      layers: [{ kind: 'data', mark: 'bar', x: 'x', y: [{ column: 'v' }] }],
      slack: { thin: true },
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    expect(charts(node)).toEqual([]);
  });

  it('leaves a chart within the limit as it is', () => {
    expect(minutes(20, { thin: true })).toEqual(minutes(20));
  });
});

describe('a thinned chart’s highest and lowest values', () => {
  const MINUTE = {
    kind: 'date',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  } as const;
  const minutesOf = (
    count: number,
    ...series: ((index: number) => number)[]
  ) => {
    const node: XyChartNode = {
      type: 'xyChart',
      title: 'Checkout error rate',
      data: {
        columns: [
          {
            id: 'x',
            label: 'Time',
            type: 'date',
            role: 'dimension',
            format: MINUTE,
          },
          ...series.map((_, index) => ({
            id: `v${index}`,
            label: SERIES[index]!,
            type: 'number' as const,
            role: 'metric' as const,
            format: { kind: 'percent' as const, fractional: false },
          })),
        ],
        rows: Array.from({ length: count }, (_, row) => [
          T0 + row * 60_000,
          ...series.map((value) => value(row)),
        ]),
      },
      layers: [
        {
          kind: 'data',
          mark: 'line',
          x: 'x',
          y: series.map((_, index) => ({ column: `v${index}` })),
        },
      ],
      slack: { thin: true },
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    return node;
  };
  const chartOf = (node: XyChartNode) =>
    (
      charts(node) as {
        chart?: {
          series: { data: { value: number }[] }[];
          axis_config: { categories: string[] };
        };
      }[]
    )[0]?.chart;
  const at = (minutes: readonly number[]) =>
    minutes.map((minute) => `14:${String(minute).padStart(2, '0')}`);
  const every = (from: number, count: number, step: number) =>
    Array.from({ length: count }, (_, index) => from + index * step);

  it('keep a one-minute spike the subset ending on the last category drops', () => {
    const chart = chartOf(minutesOf(30, (row) => (row === 2 ? 12 : 1)));
    expect(chart?.axis_config.categories).toEqual(at(every(0, 15, 2)));
    expect(chart?.series[0]?.data.map(({ value }) => value)).toEqual([
      1, 12, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    ]);
  });

  it('keep a dip only the subset ending two categories before the last holds', () => {
    const chart = chartOf(minutesOf(45, (row) => (row === 0 ? 0 : 5)));
    expect(chart?.axis_config.categories).toEqual(at(every(0, 15, 3)));
    expect(chart?.series[0]?.data.map(({ value }) => value)).toEqual([
      0, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5,
    ]);
  });

  it('end on the latest category when several subsets keep them', () => {
    const chart = chartOf(minutesOf(30, () => 1));
    expect(chart?.axis_config.categories).toEqual(at(every(1, 15, 2)));
  });

  it('draw the table when the series’ peaks sit next to each other', () => {
    const node = minutesOf(
      30,
      (row) => (row === 2 ? 12 : 1),
      (row) => (row === 3 ? 9 : 1)
    );
    expect(charts(node)).toEqual([]);
    expect(slackOf([node]).blocks.map(({ type }) => type)).toContain('table');
  });

  it('keep peaks in different subsets at the fewest wider step that holds both', () => {
    const chart = chartOf(
      minutesOf(
        30,
        (row) => (row === 2 ? 12 : 1),
        (row) => (row === 5 ? 9 : 1)
      )
    );
    expect(chart?.axis_config.categories).toEqual(at(every(2, 10, 3)));
  });

  it('keep both ends of a ramp at the fewest step that evenly spaces them', () => {
    const chart = chartOf(minutesOf(45, (row) => row));
    expect(chart?.axis_config.categories).toEqual(at(every(0, 12, 4)));
    expect(chart?.series[0]?.data.map(({ value }) => value)).toEqual(
      every(0, 12, 4)
    );
  });

  const noteOf = (node: XyChartNode) =>
    JSON.stringify(
      slackOf([node]).blocks.filter(({ type }) => type === 'context')
    );

  it('add the first point of a steady rise when no even step keeps enough points', () => {
    const node = minutesOf(30, (row) => row);
    const chart = chartOf(node);
    const kept = [0, ...every(1, 15, 2)];
    expect(chart?.axis_config.categories).toEqual(at(kept));
    expect(chart?.series[0]?.data.map(({ value }) => value)).toEqual(kept);
    expect(noteOf(node)).toContain(
      'Where Slack draws this chart, it shows every 2nd point and the first, so its first two points are closer together than drawn.'
    );
  });

  it('add the last point of a steady fall the latest subset drops', () => {
    const node = minutesOf(
      30,
      (row) => 100 - row,
      (row) => (row === 2 ? 12 : 1)
    );
    const chart = chartOf(node);
    const kept = [...every(0, 15, 2), 29];
    expect(chart?.axis_config.categories).toEqual(at(kept));
    expect(noteOf(node)).toContain(
      'Where Slack draws this chart, it shows every 2nd point and the last, so its last two points are closer together than drawn.'
    );
  });

  it('add the first point at a wider step when the fewest has no room for it', () => {
    const node = minutesOf(60, (row) => row);
    const kept = [0, ...every(3, 15, 4)];
    expect(chartOf(node)?.axis_config.categories).toEqual(at(kept));
    expect(noteOf(node)).toContain(
      'Where Slack draws this chart, it shows every 4th point and the first'
    );
  });

  it('state the added end under the table that stands in for the chart', () => {
    const node = minutesOf(30, (row) => row);
    const { blocks } = slackOf([node], { nativeBlocks: false });
    const types = blocks.map(({ type }) => type);
    expect(types).not.toContain('data_visualization');
    expect(JSON.stringify(blocks.slice(types.indexOf('table')))).toContain(
      'Where Slack draws this chart, it shows every 2nd point and the first'
    );
  });

  it('state no thinning note when the kept points are evenly spaced', () => {
    expect(noteOf(minutesOf(45, (row) => row))).not.toContain(
      'closer together'
    );
  });

  it('draw every steady 21-to-100-point rise natively with its first and last values', () => {
    for (let count = 21; count <= 100; count++) {
      const data = chartOf(minutesOf(count, (row) => row))?.series[0]?.data;
      expect(data?.[0]?.value).toBe(0);
      expect(data?.at(-1)?.value).toBe(count - 1);
      expect(data!.length).toBeLessThanOrEqual(
        SLACK_LIMITS.dataVisualizationPoints
      );
    }
  });
});
