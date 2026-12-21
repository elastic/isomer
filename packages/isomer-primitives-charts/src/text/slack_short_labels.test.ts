/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNode } from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import type { XyChartNode } from '../primitives/xy_chart/schema';

import {
  charts,
  example,
  nightshiftEvidence,
  runtime,
  slackOf,
  withoutSlackRenderer,
} from './slack_chart.fixtures';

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
