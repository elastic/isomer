/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { XyChartNode } from '../primitives/xy_chart/schema';

import {
  charts,
  drawn,
  example,
  FIVE_MINUTES,
  HOUR,
  nightshiftEvidence,
  runtime,
  T0,
  timeSeries,
} from './slack_chart.fixtures';

describe('a series missing values, on Slack', () => {
  type Fitting = NonNullable<NonNullable<XyChartNode['style']>['fitting']>;
  const valuesOf = (
    values: readonly (number | null)[],
    fitting?: Fitting,
    mark: 'line' | 'bar' = 'line'
  ) => {
    const base = timeSeries(
      values.map((_, index) => T0 + index * HOUR),
      { kind: 'date', hour: '2-digit', minute: '2-digit' }
    );
    const node: XyChartNode = {
      ...base,
      data: {
        ...base.data,
        rows: values.map((value, index) => [T0 + index * HOUR, value]),
      },
      layers: [{ kind: 'data', mark, x: 'x', y: [{ column: 'v' }] }],
      ...(fitting ? { style: { fitting } } : {}),
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    const [block] = charts(node) as {
      chart?: { series: { data: { value: number }[] }[] };
    }[];
    return block?.chart?.series[0]?.data.map(({ value }) => value);
  };
  const gappy = [null, 2, null, null, 8, null];

  it('draws as its table without a fitting, since Slack draws no gap', () => {
    expect(valuesOf(gappy)).toBeUndefined();
    expect(valuesOf(gappy, { kind: 'none', extend: 'zero' })).toBeUndefined();
  });

  it.each<[Fitting, (number | undefined)[] | undefined]>([
    [{ kind: 'zero' }, [0, 2, 0, 0, 8, 0]],
    [{ kind: 'carry', extend: 'zero' }, [0, 2, 2, 2, 8, 8]],
    [{ kind: 'lookahead', extend: 'zero' }, [2, 2, 8, 8, 8, 0]],
    [{ kind: 'average', extend: 'zero' }, [0, 2, 5, 5, 8, 0]],
    [{ kind: 'linear', extend: 'nearest' }, [2, 2, 4, 6, 8, 8]],
    [{ kind: 'nearest' }, [2, 2, 2, 8, 8, 8]],
    [{ kind: 'carry' }, undefined],
    [{ kind: 'linear' }, undefined],
  ])('fills them as the chart draws them with %o', (fitting, expected) => {
    expect(valuesOf(gappy, fitting)).toEqual(expected);
  });

  it('leaves bars unfitted, as the chart draws them', () => {
    expect(valuesOf(gappy, { kind: 'zero' }, 'bar')).toBeUndefined();
  });

  it('fills a category another series has and this one lacks', () => {
    const [x, v] = nightshiftEvidence.data.columns;
    const node: XyChartNode = {
      ...nightshiftEvidence,
      data: {
        columns: [x!, v!, { ...v!, id: 'w', label: 'w' }],
        rows: [
          [T0, 1, null],
          [T0 + FIVE_MINUTES, 2, null],
          [T0 + 2 * FIVE_MINUTES, 3, null],
          [T0, null, 10],
          [T0 + 2 * FIVE_MINUTES, null, 30],
        ],
      },
      layers: [
        {
          kind: 'data',
          mark: 'line',
          x: 'x',
          y: [{ column: 'series0' }],
          rows: [0, 3],
        },
        {
          kind: 'data',
          mark: 'line',
          x: 'x',
          y: [{ column: 'w' }],
          rows: [3, 5],
        },
      ],
      style: { fitting: { kind: 'linear' } },
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    const [block] = charts(node) as {
      chart?: { series: { data: { value: number }[] }[] };
    }[];
    expect(
      block?.chart?.series.map(({ data }) => data.map(({ value }) => value))
    ).toEqual([
      [1, 2, 3],
      [10, 20, 30],
    ]);
  });
});

// One series at hours 0, 1, 3, 5 and 6 of an hourly interval, so a fill that measures along x shows, and Slack draws 2 and 4 on the straight line across them.
const gappy = (
  values: (number | null)[],
  style: XyChartNode['style'],
  mark: 'line' | 'area' | 'bar' = 'line'
): XyChartNode => ({
  type: 'xyChart',
  title: 'Readings',
  data: {
    columns: [
      {
        id: 'time',
        label: 'Time',
        type: 'date',
        role: 'dimension',
        format: {
          kind: 'date',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'UTC',
        },
      },
      { id: 'reading', label: 'Reading', type: 'number', role: 'metric' },
    ],
    rows: [0, 1, 3, 5, 6].map((hour, index) => [
      T0 + hour * HOUR,
      values[index]!,
    ]),
  },
  layers: [{ kind: 'data', mark, x: 'time', y: [{ column: 'reading' }] }],
  axes: { x: { scale: 'temporal', interval: HOUR } },
  ...(style ? { style } : {}),
});

describe('charts Slack draws itself, filling missing points as Kibana does', () => {
  // Expected from Elastic Charts' `fitFunction` (`xy_chart/utils/fit_function.ts`) at the hours
  // with rows: `linear` and `nearest` measure along x, a `nearest` tie takes the previous value,
  // and `carry` and `lookahead` fill the one end they can reach. Hours 2 and 4 are on the line
  // Elastic Charts draws between the hours either side.
  it.each([
    [
      'zero',
      [10, 0, 0, 0, 0, 0, 40],
      '5 of 7 points are missing; the chart fills 3 with zero and 2 on a straight line between the points either side.',
    ],
    [
      'linear',
      [10, 15, 20, 25, 30, 35, 40],
      '5 of 7 points are missing; the chart fills them on a straight line between the points either side.',
    ],
    [
      'carry',
      [10, 10, 10, 10, 10, 10, 40],
      '5 of 7 points are missing; the chart fills 2 on a straight line between the points either side and 3 with the previous value.',
    ],
    [
      'lookahead',
      [10, 40, 40, 40, 40, 40, 40],
      '5 of 7 points are missing; the chart fills 2 on a straight line between the points either side and 3 with the next value.',
    ],
    [
      'average',
      [10, 25, 25, 25, 25, 25, 40],
      '5 of 7 points are missing; the chart fills 2 on a straight line between the points either side and 3 with the mean of the points either side.',
    ],
    [
      'nearest',
      [10, 10, 10, 10, 25, 40, 40],
      '5 of 7 points are missing; the chart fills 2 on a straight line between the points either side and 3 with the nearest value.',
    ],
  ] as const)('fills a %s line', (kind, values, note) => {
    expect(
      drawn(gappy([10, null, null, null, 40], { fitting: { kind } }))
    ).toEqual({
      values: [values],
      note,
    });
  });

  it.each([
    [
      'linear',
      'nearest',
      [10, 10, 17.5, 25, 32.5, 40, 40],
      '5 of 7 points are missing; the chart fills 3 on a straight line between the points either side and 2 with the nearest value.',
    ],
    [
      'average',
      'zero',
      [0, 10, 17.5, 25, 32.5, 40, 0],
      '5 of 7 points are missing; the chart fills 2 with zero, 2 on a straight line between the points either side and 1 with the mean of the points either side.',
    ],
    [
      'carry',
      'zero',
      [0, 10, 10, 10, 25, 40, 40],
      '5 of 7 points are missing; the chart fills 1 with zero, 2 on a straight line between the points either side and 2 with the previous value.',
    ],
  ] as const)(
    'fills a %s area to both ends with extend %s',
    (kind, extend, values, note) => {
      expect(
        drawn(
          gappy(
            [null, 10, null, 40, null],
            { fitting: { kind, extend } },
            'area'
          )
        )
      ).toEqual({ values: [values], note });
    }
  );

  it('fills the categories a series has no row at, as Elastic Charts marks them missing', () => {
    const node = gappy([10, 20, 30, 40, 50], { fitting: { kind: 'carry' } });
    expect(
      drawn({
        ...node,
        data: {
          columns: [
            ...node.data.columns,
            { id: 'early', label: 'Early', type: 'number', role: 'metric' },
          ],
          rows: node.data.rows.map((row, index) => [...row, index * 10]),
        },
        layers: [
          ...node.layers,
          {
            kind: 'data',
            mark: 'line',
            x: 'time',
            y: [{ column: 'early' }],
            rows: [0, 3],
          },
        ],
      })?.values
    ).toEqual([
      [10, 20, 25, 30, 35, 40, 50],
      [0, 10, 15, 20, 20, 20, 20],
    ]);
  });

  it('measures a linear fill by position on an ordinal axis', () => {
    const ordinal: XyChartNode = {
      type: 'xyChart',
      title: 'Readings',
      data: {
        columns: [
          { id: 'host', label: 'Host', type: 'string', role: 'dimension' },
          { id: 'reading', label: 'Reading', type: 'number', role: 'metric' },
        ],
        rows: ['a', 'c', 'b', 'e', 'd'].map((host, index) => [
          host,
          [10, null, null, null, 40][index]!,
        ]),
      },
      layers: [
        { kind: 'data', mark: 'line', x: 'host', y: [{ column: 'reading' }] },
      ],
      style: { fitting: { kind: 'linear' } },
    };
    expect(drawn(ordinal)?.values).toEqual([[10, 17.5, 25, 32.5, 40]]);
  });

  it('draws the pack’s Gaps and fitting example natively, carried and extended', () => {
    expect(
      drawn(example('xyChart', 'Gaps and fitting') as XyChartNode)
    ).toEqual({
      values: [[3.2, 3.2, 3.2, 4.1, 3.9, 3.9]],
      note: '3 of 6 points are missing; the chart fills them with the previous value.',
    });
  });

  it('draws the table when a fill overflows', () => {
    expect(
      drawn(gappy([1e308, null, 1e308, 1, 1], { fitting: { kind: 'average' } }))
    ).toBeUndefined();
  });

  it('draws the table when an end is still missing', () => {
    expect(
      drawn(gappy([null, 10, null, 40, null], { fitting: { kind: 'linear' } }))
    ).toBeUndefined();
    expect(
      drawn(gappy([null, 10, null, 40, null], { fitting: { kind: 'carry' } }))
    ).toBeUndefined();
  });

  it('draws the table for a gap Kibana leaves: fitting none, or a bar', () => {
    expect(
      drawn(
        gappy([10, null, 40, 40, 40], {
          fitting: { kind: 'none', extend: 'zero' },
        })
      )
    ).toBeUndefined();
    expect(
      drawn(gappy([10, null, 40, 40, 40], { fitting: { kind: 'zero' } }, 'bar'))
    ).toBeUndefined();
  });

  it('draws Nightshift’s evidence chart with a missing bucket as zero, saying so', () => {
    const rows = nightshiftEvidence.data.rows.map((row, index) =>
      index === 4 ? [row[0]!, null, row[2]!, row[3]!] : row
    );
    const gap: XyChartNode = {
      ...nightshiftEvidence,
      data: { ...nightshiftEvidence.data, rows },
    };
    expect(drawn(gap)).toBeUndefined();
    const result = drawn({ ...gap, style: { fitting: { kind: 'zero' } } });
    expect(result?.values[0]).toEqual([0, 1, 2, 3, 0, 5, 6, 7, 8, 9, 10, 11]);
    expect(result?.note).toBe(
      '1 of 36 points is missing; the chart fills it with zero.'
    );
    expect(drawn(nightshiftEvidence)?.note).toBeUndefined();
  });
});

describe('charts Slack draws itself, across a bucket no row reaches', () => {
  // Elastic Charts draws a line straight across an x no series has, whatever the fitting.
  const skipped = (changes: Partial<XyChartNode>): XyChartNode => ({
    ...nightshiftEvidence,
    data: {
      ...nightshiftEvidence.data,
      rows: nightshiftEvidence.data.rows.filter((_, index) => index !== 4),
    },
    axes: {
      ...nightshiftEvidence.axes,
      x: { scale: 'temporal', interval: FIVE_MINUTES },
    },
    ...changes,
  });

  it.each(['zero', 'none'] as const)(
    'inserts the bucket on the straight line between its neighbors with fitting %s, saying so',
    (kind) => {
      const node = skipped({ style: { fitting: { kind } } });
      expect(drawn(node)).toEqual({
        values: [
          [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
          [0.5, 2.5, 4.5, 6.5, 8.5, 10.5, 12.5, 14.5, 16.5, 18.5, 20.5, 22.5],
          [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
        ],
        note: '3 of 36 points are missing; the chart fills them on a straight line between the points either side.',
      });
      const [chart] = charts(node) as unknown as {
        chart: { axis_config: { categories: string[] } };
      }[];
      expect(chart!.chart.axis_config.categories[4]).toBe('14:20');
    }
  );

  it('draws the table for bars, which Kibana leaves an empty slot for', () => {
    const layers = nightshiftEvidence.layers.map((layer) =>
      layer.kind === 'data' ? { ...layer, mark: 'bar' as const } : layer
    );
    expect(drawn(skipped({ layers }))).toBeUndefined();
  });
});
