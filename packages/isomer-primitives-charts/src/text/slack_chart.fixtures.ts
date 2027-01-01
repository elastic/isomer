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
import { expect } from 'vitest';

import { chartsPack } from '../pack';
import type { XyChartNode } from '../primitives/xy_chart/schema';

export const runtime = createIsomerRuntime({ packs: [chartsPack] });

export const example = (type: string, name: string): PrimitiveNode => {
  const definition = chartsPack.primitives.find(
    (entry) => entry.type === type
  )!;
  return primitiveExamples(definition).find((entry) => entry.name === name)!
    .node;
};

export const slackOf = (
  body: PrimitiveNode[],
  options: SlackEnvelopeOptions = {}
) => {
  const { blocks, assets } = runtime.surfaces.slack.render(
    { type: 'composition', body },
    { heading: false, ...options }
  );
  return {
    blocks: JSON.parse(JSON.stringify(blocks)) as { type: string }[],
    assets: assets.map(({ node }) => node.type),
  };
};

/** The index of the first `data_visualization` block in `blocks`, or -1. */
export const chartIndex = (blocks: readonly { type: string }[]) =>
  blocks.findIndex(({ type }) => type === 'data_visualization');

export const charts = (node: PrimitiveNode) =>
  slackOf([node]).blocks.filter(({ type }) => type === 'data_visualization');

// The pack's definitions without their `slack` renderers, so the dispatcher's own Markdown fallback draws every chart.
export const withoutSlackRenderer = (node: PrimitiveNode) =>
  JSON.parse(
    JSON.stringify(
      renderSlackEnvelope(
        { type: 'composition', body: [node] },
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

export const T0 = Date.UTC(2026, 10, 3, 14, 0);
export const FIVE_MINUTES = 5 * 60_000;
export const SERIES = ['checkout', 'payments-api', 'cart'];

export const DAY_AND_TIME = {
  kind: 'date',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
  timeZoneName: 'short',
} as const;

export const MINUTES = {
  kind: 'date',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
} as const;

// The shape Kibana's Nightshift maps its evidence chart to (`evidenceChartToXyChart`, kibana#309567).
export const nightshiftEvidence: XyChartNode = {
  type: 'xyChart',
  title: 'Checkout error rate',
  data: {
    columns: [
      {
        id: 'x',
        label: 'Time',
        type: 'date',
        role: 'dimension',
        format: DAY_AND_TIME,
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

export const HOUR = 3_600_000;

/** A line of `values` at `epochs` on a time axis whose x column has `format`. */
export const timeSeries = (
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

/** The fields of a chart Slack draws that these tests read. */
export interface DrawnChart {
  readonly series?: {
    readonly name: string;
    readonly data: readonly {
      readonly label: string;
      readonly value: number;
    }[];
  }[];
  readonly segments?: readonly {
    readonly label: string;
    readonly value: number;
  }[];
  readonly axis_config?: {
    readonly categories: string[];
    readonly x_label?: string;
    readonly y_label?: string;
  };
}

/** The chart Slack draws for `node`, which must validate; `undefined` when it draws none. */
export const nativeChart = (node: PrimitiveNode): DrawnChart | undefined => {
  expect(
    runtime.validate({ type: 'composition', body: [node] }).errors
  ).toEqual([]);
  const [block] = charts(node) as { chart?: DrawnChart }[];
  return block?.chart;
};

export const axisConfigOf = (node: XyChartNode) =>
  nativeChart(node)?.axis_config;

export const categoriesOf = (node: XyChartNode) =>
  axisConfigOf(node)?.categories;

// A native chart's values and the line under it; `undefined` when Slack does not draw it.
export const drawn = (node: XyChartNode) => {
  expect(
    runtime.validate({ type: 'composition', body: [node] }).errors
  ).toEqual([]);
  const { blocks } = slackOf([node]);
  const index = chartIndex(blocks);
  if (index === -1) {
    return undefined;
  }
  const { chart } = blocks[index] as { chart?: DrawnChart };
  const next = blocks[index + 1] as {
    type: string;
    elements?: { text: string }[];
  };
  return {
    values: chart!.series!.map(({ data }) => data.map(({ value }) => value)),
    note: next?.type === 'context' ? next.elements![0]!.text : undefined,
  };
};
