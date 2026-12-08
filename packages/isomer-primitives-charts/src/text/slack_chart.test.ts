/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import {
  createPrimitiveDispatcher,
  primitiveExamples,
  type PrimitiveNode,
} from '@elastic/isomer-sdk';
import {
  renderSlackEnvelope,
  type SlackEnvelopeOptions,
} from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../pack';
import type { XyChartNode } from '../primitives/xy_chart/schema';

const runtime = createIsomerRuntime({ packs: [chartsPack] });

const example = (type: string, name: string): PrimitiveNode => {
  const definition = chartsPack.primitives.find(
    (entry) => entry.type === type
  )!;
  return primitiveExamples(definition).find((entry) => entry.name === name)!
    .node;
};

const slackOf = (body: PrimitiveNode[], options: SlackEnvelopeOptions = {}) => {
  const { blocks, assets } = runtime.surfaces.slack.render(
    { type: 'view', body },
    { heading: false, ...options }
  );
  return {
    blocks: JSON.parse(JSON.stringify(blocks)) as { type: string }[],
    assets: assets.map(({ node }) => node.type),
  };
};

const charts = (node: PrimitiveNode) =>
  slackOf([node]).blocks.filter(({ type }) => type === 'data_visualization');

// The pack's definitions without their `slack` renderers, so the dispatcher's own Markdown fallback draws every chart.
const withoutSlackRenderer = (node: PrimitiveNode) =>
  JSON.parse(
    JSON.stringify(
      renderSlackEnvelope(
        { type: 'view', body: [node] },
        createPrimitiveDispatcher(
          chartsPack.primitives.map(
            ({
              renderers: { slack: _slack, ...renderers },
              ...definition
            }) => ({
              ...definition,
              renderers,
            })
          )
        ),
        { heading: false }
      ).blocks
    )
  ) as unknown;

const T0 = Date.UTC(2026, 10, 3, 14, 0);
const FIVE_MINUTES = 5 * 60_000;
const SERIES = ['checkout', 'payments-api', 'cart'];

// The shape Kibana's Nightshift maps its evidence chart to (`evidenceChartToXyChart`, kibana#309567).
const nightshiftEvidence: XyChartNode = {
  type: 'xyChart',
  title: 'Checkout error rate',
  data: {
    columns: [
      {
        id: 'x',
        label: 'Time',
        type: 'date',
        role: 'dimension',
        format: {
          kind: 'date',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'UTC',
          timeZoneName: 'short',
        },
      },
      ...SERIES.map((label, index) => ({
        id: `series${index}`,
        label,
        type: 'number' as const,
        role: 'metric' as const,
        format: {
          kind: 'percent' as const,
          fractional: false,
          maximumFractionDigits: 2,
        },
      })),
    ],
    rows: Array.from({ length: 12 }, (_, index) => [
      T0 + index * FIVE_MINUTES,
      index,
      index * 2 + 0.5,
      12 - index,
    ]),
  },
  layers: [
    {
      kind: 'data',
      mark: 'line',
      x: 'x',
      y: SERIES.map((_, index) => ({ column: `series${index}` })),
    },
    {
      kind: 'annotations',
      events: [
        {
          kind: 'point',
          at: T0 + 7 * 60_000,
          label: 'payments-api deploy',
          text: 'payments-api deploy',
        },
      ],
    },
  ],
  axes: { x: { scale: 'temporal' }, y: { title: 'Errors' } },
};

describe('charts Slack draws itself', () => {
  it('draws a vertical line of values at every category as a line chart', () => {
    const hours = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00'];
    const values = [120, 98, 143, 210, 187, 164];
    expect(charts(example('xyChart', 'Time series line'))).toEqual([
      {
        type: 'data_visualization',
        title: 'Requests over time',
        chart: {
          type: 'line',
          series: [
            {
              name: 'Count of records',
              data: hours.map((label, index) => ({
                label,
                value: values[index],
              })),
            },
          ],
          axis_config: { categories: hours },
        },
      },
    ]);
  });

  it('draws a one-layer pie as its slices', () => {
    expect(charts(example('partitionChart', 'Pie'))).toEqual([
      {
        type: 'data_visualization',
        title: 'Requests by response code',
        chart: {
          type: 'pie',
          segments: [
            { label: '200', value: 8412 },
            { label: '404', value: 1204 },
            { label: '301', value: 655 },
            { label: '500', value: 382 },
          ],
        },
      },
    ]);
  });

  it.each(['Nested pie with values', 'Treemap'])(
    'draws a partitionChart %s as its Markdown',
    (name) => {
      const node = example('partitionChart', name);
      expect(slackOf([node]).blocks).toEqual(withoutSlackRenderer(node));
      expect(charts(node)).toEqual([]);
    }
  );

  it('draws any other chart as its Markdown, exactly as without a slack renderer', () => {
    const node = example('xyChart', 'Horizontal bars');
    expect(slackOf([node]).blocks).toEqual(withoutSlackRenderer(node));
    expect(charts(node)).toEqual([]);
  });

  it('draws a series with two values at one category as its Markdown', () => {
    const node: XyChartNode = {
      type: 'xyChart',
      title: 'Repeated category',
      data: {
        columns: [
          { id: 'x', label: 'X', type: 'string', role: 'dimension' },
          { id: 'v', label: 'V', type: 'number', role: 'metric' },
        ],
        rows: [
          ['A', 1],
          ['A', 2],
          ['B', 3],
        ],
      },
      layers: [{ kind: 'data', mark: 'bar', x: 'x', y: [{ column: 'v' }] }],
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    expect(charts(node)).toEqual([]);
  });

  it('draws smooth lines natively, joining the same points', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      style: { interpolation: 'smooth' },
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    expect(charts(node)).toEqual(charts(nightshiftEvidence));
    expect(charts(node)).toHaveLength(1);
  });

  it('draws stepped lines as their Markdown, since Slack would draw a held value as a ramp', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      style: { interpolation: 'stepped' },
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    expect(charts(node)).toEqual([]);
  });

  describe('draws as its Markdown, where the native chart would mislead', () => {
    const dataLayer = nightshiftEvidence.layers[0] as Extract<
      XyChartNode['layers'][number],
      { kind: 'data' }
    >;
    const [first, second, third] = dataLayer.y;
    it.each<[string, XyChartNode]>([
      [
        'series stacked on each other',
        {
          ...nightshiftEvidence,
          layers: [{ ...dataLayer, mark: 'bar', stack: 'stacked' }],
        },
      ],
      [
        'a lone series stacked as a percentage',
        {
          ...nightshiftEvidence,
          layers: [
            { ...dataLayer, mark: 'area', stack: 'percentage', y: [first!] },
          ],
        },
      ],
      [
        'a series on y2',
        {
          ...nightshiftEvidence,
          layers: [
            { ...dataLayer, y: [first!, { ...second!, axis: 'y2' }, third!] },
          ],
        },
      ],
      [
        'a log y axis',
        {
          ...nightshiftEvidence,
          data: {
            ...nightshiftEvidence.data,
            rows: nightshiftEvidence.data.rows.map((row) =>
              row.map((cell, index) => (index === 0 ? cell : Number(cell) + 1))
            ),
          },
          axes: {
            ...nightshiftEvidence.axes,
            y: { ...nightshiftEvidence.axes!.y, scale: 'log' },
          },
        },
      ],
      [
        'lines and bars together',
        {
          ...nightshiftEvidence,
          layers: [
            { ...dataLayer, y: [first!, second!] },
            { ...dataLayer, mark: 'bar', y: [third!] },
          ],
        },
      ],
    ])('%s', (_, node) => {
      expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual(
        []
      );
      expect(charts(node)).toEqual([]);
    });
  });

  it('draws evenly spaced numbers on a linear x axis natively', () => {
    const node: XyChartNode = {
      type: 'xyChart',
      title: 'Latency by load',
      data: {
        columns: [
          { id: 'x', label: 'Load', type: 'number', role: 'dimension' },
          { id: 'v', label: 'Latency', type: 'number', role: 'metric' },
        ],
        rows: [
          [0.1, 5],
          [0.2, 7],
          [0.3, 12],
        ],
      },
      layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'v' }] }],
      axes: { x: { scale: 'linear' } },
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    expect(charts(node)).toHaveLength(1);
  });

  it('draws a time axis missing a bucket as its Markdown, since Slack would close the gap', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      data: {
        ...nightshiftEvidence.data,
        rows: nightshiftEvidence.data.rows.filter((_, index) => index !== 5),
      },
    };
    expect(slackOf([node]).blocks).toEqual(withoutSlackRenderer(node));
    expect(charts(node)).toEqual([]);
  });

  it('draws Nightshift’s evidence chart natively, under its sentences and their event', () => {
    expect(
      runtime.validate({ type: 'view', body: [nightshiftEvidence] }).errors
    ).toEqual([]);
    const { blocks } = slackOf([nightshiftEvidence]);
    const chart = blocks.findIndex(({ type }) => type === 'data_visualization');
    const event = blocks.findIndex((block) =>
      JSON.stringify(block).includes(
        'Event: payments-api deploy at Nov 3, 14:07 UTC.'
      )
    );
    expect(event).toBeGreaterThanOrEqual(0);
    expect(event).toBeLessThan(chart);
    const categories = Array.from(
      { length: 12 },
      (_, index) => `Nov 3, 14:${String(index * 5).padStart(2, '0')} UTC`
    );
    expect(blocks[chart]).toEqual({
      type: 'data_visualization',
      title: 'Checkout error rate',
      chart: {
        type: 'line',
        series: SERIES.map((name, column) => ({
          name,
          data: categories.map((label, row) => ({
            label,
            value: nightshiftEvidence.data.rows[row]![column + 1],
          })),
        })),
        axis_config: { categories, y_label: 'Errors' },
      },
    });
  });

  it('draws the series of a chart with annotations and reference lines, as without them', () => {
    const [data, annotations] = nightshiftEvidence.layers;
    const helpers: XyChartNode = {
      ...nightshiftEvidence,
      layers: [
        data!,
        { kind: 'referenceLines', lines: [{ value: 10, label: 'SLO' }] },
        annotations!,
      ],
    };
    expect(runtime.validate({ type: 'view', body: [helpers] }).errors).toEqual(
      []
    );
    const dataOnly: XyChartNode = { ...nightshiftEvidence, layers: [data!] };
    const [chart] = charts(dataOnly);
    expect(chart).toBeDefined();
    expect(charts(helpers)).toEqual([chart]);
  });
});

const HOUR = 3_600_000;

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

// A native chart's values and the line under it; `undefined` when Slack does not draw it.
const drawn = (node: XyChartNode) => {
  expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
  const { blocks } = slackOf([node]);
  const index = blocks.findIndex(({ type }) => type === 'data_visualization');
  if (index === -1) {
    return undefined;
  }
  const { chart } = blocks[index] as unknown as {
    chart: { series: { data: { value: number }[] }[] };
  };
  const next = blocks[index + 1] as {
    type: string;
    elements?: { text: string }[];
  };
  return {
    values: chart.series.map(({ data }) => data.map(({ value }) => value)),
    note: next?.type === 'context' ? next.elements![0]!.text : undefined,
  };
};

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
      expect(chart!.chart.axis_config.categories[4]).toBe('Nov 3, 14:20 UTC');
    }
  );

  it('draws the table for bars, which Kibana leaves an empty slot for', () => {
    const layers = nightshiftEvidence.layers.map((layer) =>
      layer.kind === 'data' ? { ...layer, mark: 'bar' as const } : layer
    );
    expect(drawn(skipped({ layers }))).toBeUndefined();
  });
});

describe('charts Slack draws itself, when the host also uploads pictures', () => {
  it('draws a chart Slack can draw, with its picture as the fallback', () => {
    const native = slackOf([nightshiftEvidence], { collectAssets: true });
    expect(native.blocks.map(({ type }) => type)).toContain(
      'data_visualization'
    );
    expect(native.assets).toEqual([]);
    const fallback = slackOf([nightshiftEvidence], {
      collectAssets: true,
      nativeBlocks: false,
    });
    expect(fallback.blocks.map(({ type }) => type)).toContain('image');
    expect(fallback.blocks.map(({ type }) => type)).not.toContain(
      'data_visualization'
    );
    expect(fallback.assets).toEqual(['xyChart']);
  });

  it('sends the picture of a chart Slack cannot draw', () => {
    expect(
      slackOf([example('xyChart', 'Horizontal bars')], { collectAssets: true })
    ).toEqual({
      blocks: [expect.objectContaining({ type: 'image' })],
      assets: ['xyChart'],
    });
  });
});
