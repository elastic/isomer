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
  SLACK_LIMITS,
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

  it('draws Nightshift’s evidence chart natively, above its event section', () => {
    expect(
      runtime.validate({ type: 'view', body: [nightshiftEvidence] }).errors
    ).toEqual([]);
    const { blocks } = slackOf([nightshiftEvidence]);
    const chart = blocks.findIndex(({ type }) => type === 'data_visualization');
    const event = blocks.findIndex((block) =>
      JSON.stringify(block).includes('*payments-api deploy* · Nov 3, 14:07 UTC')
    );
    expect(event).toBe(chart + 1);
    const categories = Array.from(
      { length: 12 },
      (_, index) => `14:${String(index * 5).padStart(2, '0')}`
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
        axis_config: {
          categories,
          x_label: 'Nov 3, UTC',
          y_label: 'Errors (%)',
        },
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

describe('labels past Slack’s 20 characters', () => {
  const LONG = [
    'checkout-service-eu-west-1',
    'checkout-service-us-east-1',
    'cart',
  ];
  const named = (labels: readonly string[]): XyChartNode => ({
    ...nightshiftEvidence,
    data: {
      ...nightshiftEvidence.data,
      columns: nightshiftEvidence.data.columns.map((column, index) =>
        index === 0 ? column : { ...column, label: labels[index - 1]! }
      ),
    },
  });
  const contexts = (blocks: readonly { type: string }[]) =>
    blocks.flatMap((block) =>
      block.type === 'context'
        ? (block as unknown as { elements: { text: string }[] }).elements.map(
            ({ text }) => text
          )
        : []
    );

  it('draws the chart with each name shortened in the middle, and names them in full under it', () => {
    const node = named(LONG);
    const { blocks } = slackOf([node]);
    const [chart] = charts(node) as unknown as {
      chart: { series: { name: string }[] };
    }[];
    expect(chart!.chart.series.map(({ name }) => name)).toEqual([
      'checkout-…-eu-west-1',
      'checkout-…-us-east-1',
      'cart',
    ]);
    expect(contexts(blocks)).toContain(
      'The chart shortens checkout-service-eu-west-1 to checkout-…-eu-west-1 and checkout-service-us-east-1 to checkout-…-us-east-1.'
    );
    const fallback = JSON.stringify(
      slackOf([node], { nativeBlocks: false }).blocks
    );
    for (const name of LONG) {
      expect(fallback).toContain(name);
    }
  });

  it('draws the chart’s table when two names read alike once shortened', () => {
    const node = named([
      'checkout-service-a-eu-west-1',
      'checkout-service-b-eu-west-1',
      'cart',
    ]);
    expect(charts(node)).toEqual([]);
    expect(slackOf([node]).blocks).toEqual(withoutSlackRenderer(node));
  });

  it('adds no line when every name fits', () => {
    expect(
      contexts(slackOf([nightshiftEvidence]).blocks).some((text) =>
        text.startsWith('The chart shortens')
      )
    ).toBe(false);
  });

  it('shortens the categories of an ordinal axis, and a pie’s slices', () => {
    const services = ['checkout-service-eu-west-1', 'cart'];
    const bars: XyChartNode = {
      type: 'xyChart',
      title: 'Errors by service',
      data: {
        columns: [
          { id: 's', label: 'Service', type: 'string', role: 'dimension' },
          { id: 'v', label: 'Errors', type: 'number', role: 'metric' },
        ],
        rows: services.map((service, index) => [service, index + 1]),
      },
      layers: [{ kind: 'data', mark: 'bar', x: 's', y: [{ column: 'v' }] }],
    };
    expect(runtime.validate({ type: 'view', body: [bars] }).errors).toEqual([]);
    const [chart] = charts(bars) as unknown as {
      chart: {
        axis_config: { categories: string[] };
        series: { data: { label: string }[] }[];
      };
    }[];
    expect(chart!.chart.axis_config.categories).toEqual([
      'checkout-…-eu-west-1',
      'cart',
    ]);
    expect(chart!.chart.series[0]!.data.map(({ label }) => label)).toEqual([
      'checkout-…-eu-west-1',
      'cart',
    ]);
    const pie = example('partitionChart', 'Pie') as PrimitiveNode & {
      data: { rows: unknown[][] };
    };
    const longPie = {
      ...pie,
      data: {
        ...pie.data,
        rows: pie.data.rows.map(([label, ...rest], index) => [
          index === 0 ? `${String(label)}-response-code-label` : label,
          ...rest,
        ]),
      },
    };
    const [slices] = charts(longPie) as unknown as {
      chart: { segments: { label: string }[] };
    }[];
    expect(slices!.chart.segments[0]!.label).toBe('200-respo…code-label');
  });
});

const HOUR = 3_600_000;

/** A line of `values` at `epochs` on a time axis whose x column has `format`. */
const timeSeries = (
  epochs: readonly number[],
  format?: Extract<
    XyChartNode['data']['columns'][number]['format'],
    { kind: 'date' }
  >
): XyChartNode => ({
  type: 'xyChart',
  title: 'Requests',
  data: {
    columns: [
      {
        id: 'x',
        label: 'Time',
        type: 'date',
        role: 'dimension',
        ...(format ? { format } : {}),
      },
      { id: 'v', label: 'Requests', type: 'number', role: 'metric' },
    ],
    rows: epochs.map((epoch, index) => [epoch, index]),
  },
  layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'v' }] }],
});

const axisConfigOf = (node: XyChartNode) => {
  expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
  const [chart] = charts(node) as {
    chart?: { axis_config?: { categories: string[]; x_label?: string } };
  }[];
  return chart?.chart?.axis_config;
};

const categoriesOf = (node: XyChartNode) => axisConfigOf(node)?.categories;

const DAY_AND_TIME = {
  kind: 'date',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
  timeZoneName: 'short',
} as const;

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

describe('annotations and reference lines below a chart Slack draws', () => {
  const [data, annotations] = nightshiftEvidence.layers;
  const helpers: XyChartNode = {
    ...nightshiftEvidence,
    layers: [
      data!,
      { kind: 'referenceLines', lines: [{ value: 10, label: 'SLO' }] },
      annotations!,
    ],
    interactions: { link: { href: 'https://example.com/a', label: 'Open' } },
  };
  const EVENT = 'Event: payments-api deploy at Nov 3, 14:07 UTC.';
  const LINE = 'Reference line: SLO at 10%.';

  it('are a marked section, then a caption, between the chart and its link', () => {
    const node: XyChartNode = { ...helpers, slack: { annotations: 'below' } };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    const { blocks } = slackOf([node]);
    const types = blocks.map(({ type }) => type);
    const chart = types.indexOf('data_visualization');
    const [marked] = blocks.slice(chart + 1);
    expect(marked).toMatchObject({ type: 'section' });
    expect(JSON.stringify(marked)).toMatch(
      /"text":"\S+ \*payments-api deploy\* · Nov 3, 14:07 UTC"/u
    );
    expect(blocks[chart + 2]).toEqual({
      type: 'context',
      elements: [{ type: 'plain_text', text: LINE }],
    });
    expect(JSON.stringify(blocks.slice(chart + 3))).toContain(
      'https://example.com/a'
    );
    expect(JSON.stringify(blocks.slice(0, chart))).not.toContain(
      'payments-api deploy'
    );
    expect(JSON.stringify(blocks.slice(0, chart))).not.toContain('SLO');
    expect(charts(node)).toEqual(charts(helpers));
  });

  it('group annotations of one name and color on one line', () => {
    const at = (minutes: number, label: string) => ({
      kind: 'point' as const,
      at: T0 + minutes * 60_000,
      label,
    });
    const node: XyChartNode = {
      ...helpers,
      layers: [
        data!,
        {
          kind: 'annotations',
          events: [at(1, 'Delayed'), at(2, 'Cancelled'), at(3, 'Delayed')],
        },
      ],
      slack: { annotations: 'below' },
    };
    const sections = slackOf([node]).blocks.filter(
      ({ type }) => type === 'section'
    );
    expect(sections).toHaveLength(1);
    const lines = JSON.stringify(sections[0]).split('\\n');
    expect(lines.filter((line) => line.includes('*Delayed*'))).toHaveLength(1);
    expect(lines.filter((line) => line.includes('*Cancelled*'))).toHaveLength(
      1
    );
  });

  it('escape `mrkdwn` markup in a name', () => {
    const [data] = helpers.layers;
    const node: XyChartNode = {
      ...helpers,
      layers: [
        data!,
        {
          kind: 'annotations',
          events: [
            { kind: 'point', at: T0 + 60_000, label: '<!channel> & co' },
          ],
        },
      ],
    };
    const text = JSON.stringify(
      slackOf([node]).blocks.find(({ type }) => type === 'section')
    );
    expect(text).toContain('&lt;!channel&gt; &amp; co');
    expect(text).not.toContain('<!channel>');
  });

  it('keep annotations of one name but different colors on separate lines', () => {
    const [data] = helpers.layers;
    const at = (minutes: number, hex: string) => ({
      kind: 'point' as const,
      at: T0 + minutes * 60_000,
      label: 'Deploy',
      color: { light: hex, dark: hex },
    });
    const node: XyChartNode = {
      ...helpers,
      layers: [
        data!,
        {
          kind: 'annotations',
          events: [at(1, '#0000ff'), at(2, '#0088ff')],
        },
      ],
    };
    const section = slackOf([node]).blocks.find(
      ({ type }) => type === 'section'
    );
    expect(
      JSON.stringify(section)
        .split('\\n')
        .filter((line) => line.includes('*Deploy*'))
    ).toHaveLength(2);
  });

  it('stay a caption under the chart’s fallback', () => {
    const node: XyChartNode = { ...helpers, slack: { annotations: 'below' } };
    const { blocks } = slackOf([node], { nativeBlocks: false });
    const table = blocks.findIndex(({ type }) => type === 'table');
    expect(table).toBeGreaterThan(-1);
    expect(blocks[table + 1]).toMatchObject({ type: 'section' });
    expect(blocks[table + 2]).toMatchObject({ type: 'context' });
    expect(JSON.stringify(blocks.slice(0, table))).not.toContain(EVENT);
  });

  it('stay sentences above it when one is past a caption’s limit', () => {
    const label = 'x'.repeat(SLACK_LIMITS.sectionTextChars);
    const [data] = helpers.layers;
    const long: XyChartNode = {
      ...helpers,
      layers: [
        data!,
        {
          kind: 'annotations',
          events: [{ kind: 'point', at: T0 + 7 * 60_000, label }],
        },
      ],
    };
    const below: XyChartNode = { ...long, slack: { annotations: 'below' } };
    expect(runtime.validate({ type: 'view', body: [below] }).errors).toEqual(
      []
    );
    const { blocks } = slackOf([below]);
    expect(blocks).toEqual(slackOf([long]).blocks);
    expect(JSON.stringify(blocks)).not.toContain('"type":"section"');
  });

  it('stay sentences above it with `above`', () => {
    const above: XyChartNode = { ...helpers, slack: { annotations: 'above' } };
    const { blocks } = slackOf([above]);
    const chart = blocks.findIndex(({ type }) => type === 'data_visualization');
    expect(JSON.stringify(blocks.slice(0, chart))).toContain(EVENT);
    expect(JSON.stringify(blocks.slice(0, chart))).toContain(LINE);
    expect(blocks.map(({ type }) => type)).not.toContain('context');
  });

  it('stay sentences where Slack cannot draw the chart', () => {
    const stepped: XyChartNode = {
      ...helpers,
      style: { interpolation: 'stepped' },
    };
    const below: XyChartNode = { ...stepped, slack: { annotations: 'below' } };
    expect(slackOf([below]).blocks).toEqual(slackOf([stepped]).blocks);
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

describe('the summary of a chart Slack draws', () => {
  const SUMMARY =
    'Checkout error rate: checkout and payments-api and cart by Time, from 0% to 22.5%.';
  const EVENT = 'Event: payments-api deploy at Nov 3, 14:07 UTC.';
  const at = (node: XyChartNode, options: SlackEnvelopeOptions = {}) => {
    const blocks = slackOf([node], options).blocks;
    const chart = blocks.findIndex(({ type }) =>
      ['data_visualization', 'table'].includes(type)
    );
    return {
      blocks,
      chart,
      above: JSON.stringify(blocks.slice(0, chart)),
      below: JSON.stringify(blocks.slice(chart + 1)),
    };
  };

  it('is above it by default', () => {
    const { above, below } = at(nightshiftEvidence);
    expect(above).toContain(SUMMARY);
    expect(below).not.toContain(SUMMARY);
  });

  it('is a caption under it with `below`, while the other sentences stay above', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      slack: { summary: 'below', annotations: 'above' },
    };
    expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
    const { blocks, chart, above } = at(node);
    expect(blocks[chart + 1]).toEqual({
      type: 'context',
      elements: [{ type: 'plain_text', text: SUMMARY }],
    });
    expect(above).not.toContain(SUMMARY);
    expect(above).toContain(EVENT);
  });

  it('is left out beside it with `none`, and kept with its fallback', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      slack: { summary: 'none', annotations: 'above' },
    };
    const native = at(node);
    expect(JSON.stringify(native.blocks)).not.toContain(SUMMARY);
    expect(native.above).toContain(EVENT);
    const fallback = at(node, { nativeBlocks: false });
    expect(fallback.blocks[fallback.chart]!.type).toBe('table');
    expect(fallback.above).toContain(SUMMARY);
    expect(
      runtime.surfaces.slack.render({ type: 'view', body: [node] }).text
    ).toContain(SUMMARY);
  });

  it('stays above it with `none` when the host’s fallback is its sentences', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      slack: { summary: 'none', annotations: 'above' },
    };
    const options = { nativeFallback: 'summary' } as const;
    expect(at(node, options).above).toContain(SUMMARY);
    expect(
      JSON.stringify(
        slackOf([node], { ...options, nativeBlocks: false }).blocks
      )
    ).toContain(SUMMARY);
  });

  it('stays above it with `below` when past a caption’s limit', () => {
    const long: XyChartNode = {
      ...nightshiftEvidence,
      title: 'x'.repeat(SLACK_LIMITS.contextElementChars),
    };
    const below: XyChartNode = { ...long, slack: { summary: 'below' } };
    expect(slackOf([below]).blocks).toEqual(slackOf([long]).blocks);
  });

  it('stays where it is when Slack cannot draw the chart', () => {
    const stepped: XyChartNode = {
      ...nightshiftEvidence,
      style: { interpolation: 'stepped' },
    };
    const none: XyChartNode = { ...stepped, slack: { summary: 'none' } };
    expect(slackOf([none]).blocks).toEqual(slackOf([stepped]).blocks);
  });
});
