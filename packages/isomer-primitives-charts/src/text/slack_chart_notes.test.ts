/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLACK_LIMITS,
  type SlackEnvelopeOptions,
} from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import type { XyChartNode } from '../primitives/xy_chart/schema';

import {
  chartIndex,
  charts,
  nightshiftEvidence,
  runtime,
  slackOf,
  T0,
} from './slack_chart.fixtures';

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
  const LINE = 'Reference line: SLO at 10%.';
  type RichText = { type: string; text?: string; elements?: RichText[] };
  const textOf = ({ text = '', elements = [] }: RichText): string =>
    text + elements.map(textOf).join('');
  const flat = (element: RichText): RichText[] => [
    element,
    ...(element.elements ?? []).flatMap(flat),
  ];
  // The text of each bulleted item in the blocks after `index`.
  const itemsAfter = (blocks: readonly RichText[], index: number) =>
    blocks
      .slice(index + 1)
      .flatMap(({ elements = [] }) => elements)
      .filter(({ type }) => type === 'rich_text_list')
      .flatMap(({ elements = [] }) => elements.map(textOf));
  const withEvents = (
    events: NonNullable<
      Extract<XyChartNode['layers'][number], { kind: 'annotations' }>['events']
    >
  ): XyChartNode => ({
    ...helpers,
    layers: [data!, { kind: 'annotations', events }],
  });

  it('are a bulleted list, then the reference lines, between the chart and its link by default', () => {
    expect(
      runtime.validate({ type: 'composition', body: [helpers] }).errors
    ).toEqual([]);
    const { blocks } = slackOf([helpers]);
    const chart = chartIndex(blocks);
    expect(itemsAfter(blocks, chart)).toEqual([
      'payments-api deploy · Nov 3, 14:07 UTC',
    ]);
    expect(
      (blocks.slice(chart + 1) as RichText[]).flatMap(flat)
    ).toContainEqual({
      type: 'text',
      text: 'payments-api deploy',
      style: { bold: true },
    });
    const after = JSON.stringify(blocks.slice(chart + 1));
    expect(after.indexOf('rich_text_list')).toBeLessThan(after.indexOf(LINE));
    expect(after.indexOf(LINE)).toBeLessThan(after.indexOf('example.com/a'));
    const before = JSON.stringify(blocks.slice(0, chart));
    expect(before).not.toContain('payments-api deploy');
    expect(before).not.toContain('SLO');
    const above: XyChartNode = { ...helpers, slack: { annotations: 'above' } };
    expect(charts(helpers)).toEqual(charts(above));
  });

  it('list each name once, with all its times', () => {
    const point = (minutes: number, label: string) => ({
      kind: 'point' as const,
      at: T0 + minutes * 60_000,
      label,
    });
    const node = withEvents([
      point(1, 'Delayed'),
      point(2, 'Cancelled'),
      point(3, 'Delayed'),
    ]);
    const { blocks } = slackOf([node]);
    const chart = chartIndex(blocks);
    expect(itemsAfter(blocks, chart)).toEqual([
      'Delayed · Nov 3, 14:01 UTC; Nov 3, 14:03 UTC',
      'Cancelled · Nov 3, 14:02 UTC',
    ]);
  });

  it('keep Slack markup in a name literal', () => {
    const { blocks } = slackOf([
      withEvents([{ kind: 'point', at: T0 + 60_000, label: '<!channel> *x*' }]),
    ]);
    const chart = chartIndex(blocks);
    expect(itemsAfter(blocks, chart)).toEqual([
      '<!channel> *x* · Nov 3, 14:01 UTC',
    ]);
    expect(JSON.stringify(blocks)).not.toContain('mrkdwn');
  });

  it('stay under the chart’s fallback', () => {
    const { blocks } = slackOf([helpers], { nativeBlocks: false });
    const table = blocks.findIndex(({ type }) => type === 'table');
    expect(table).toBeGreaterThan(-1);
    expect(JSON.stringify(blocks.slice(0, table))).not.toContain(
      'payments-api deploy'
    );
    expect(JSON.stringify(blocks.slice(table + 1))).toContain(
      'payments-api deploy'
    );
  });

  it('are the same list and sentence above it with `above`', () => {
    const above: XyChartNode = { ...helpers, slack: { annotations: 'above' } };
    const { blocks } = slackOf([above]);
    const chart = chartIndex(blocks);
    expect(itemsAfter(blocks.slice(0, chart), -1)).toEqual(
      itemsAfter(slackOf([helpers]).blocks, chart)
    );
    expect(JSON.stringify(blocks.slice(0, chart))).toContain(LINE);
    expect(itemsAfter(blocks, chart)).toEqual([]);
    expect(JSON.stringify(blocks)).not.toContain('Event: ');
  });

  it('name an unlabelled point and range as Kibana does', () => {
    const { blocks } = slackOf([
      withEvents([
        { kind: 'point', at: T0 + 60_000 },
        { kind: 'range', from: T0 + 120_000, to: T0 + 180_000 },
      ]),
    ]);
    const chart = chartIndex(blocks);
    expect(itemsAfter(blocks, chart)).toEqual([
      'Event · Nov 3, 14:01 UTC',
      'Event range · Nov 3, 14:02 UTC to Nov 3, 14:03 UTC',
    ]);
  });

  it('stay sentences where Slack cannot draw the chart', () => {
    const stepped: XyChartNode = {
      ...helpers,
      style: { interpolation: 'stepped' },
    };
    const above: XyChartNode = { ...stepped, slack: { annotations: 'above' } };
    const { blocks } = slackOf([stepped]);
    expect(chartIndex(blocks)).toBe(-1);
    expect(JSON.stringify(blocks)).toContain(LINE);
    expect(blocks).toEqual(slackOf([above]).blocks);
  });
});

describe('the summary of a chart Slack draws', () => {
  const SUMMARY =
    'Checkout error rate: checkout, payments-api, and cart by Time, from 0% to 22.5%.';
  const EVENT = '"text":"payments-api deploy"';
  const placed = (node: XyChartNode, options: SlackEnvelopeOptions = {}) => {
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
    const { above, below } = placed(nightshiftEvidence);
    expect(above).toContain(SUMMARY);
    expect(below).not.toContain(SUMMARY);
  });

  it('is a caption under it with `below`, while the other sentences stay above', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      slack: { summary: 'below', annotations: 'above' },
    };
    expect(
      runtime.validate({ type: 'composition', body: [node] }).errors
    ).toEqual([]);
    const { blocks, chart, above } = placed(node);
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
    const native = placed(node);
    expect(JSON.stringify(native.blocks)).not.toContain(SUMMARY);
    expect(native.above).toContain(EVENT);
    const fallback = placed(node, { nativeBlocks: false });
    expect(fallback.blocks[fallback.chart]!.type).toBe('table');
    expect(fallback.above).toContain(SUMMARY);
    expect(
      runtime.surfaces.slack.render({ type: 'composition', body: [node] }).text
    ).toContain(SUMMARY);
  });

  it('stays above it with `none` when the host’s fallback is its sentences', () => {
    const node: XyChartNode = {
      ...nightshiftEvidence,
      slack: { summary: 'none', annotations: 'above' },
    };
    const options = { nativeFallback: 'summary' } as const;
    expect(placed(node, options).above).toContain(SUMMARY);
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
    const { blocks } = slackOf([stepped]);
    expect(blocks.map(({ type }) => type)).toContain('table');
    expect(JSON.stringify(blocks)).toContain(SUMMARY);
    expect(slackOf([none]).blocks).toEqual(blocks);
  });
});
