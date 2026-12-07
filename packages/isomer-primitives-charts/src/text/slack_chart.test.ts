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
