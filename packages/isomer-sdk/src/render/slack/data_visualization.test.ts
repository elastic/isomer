/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { SlackBlock, SlackContainerChildBlock } from './blocks';
import { SLACK_LIMITS } from './blocks';
import { slackContainer } from './container';
import { line, pie } from './data_visualization.fixtures';
import type { SlackEnvelopeDispatcher } from './envelope';
import { slackWithFallback } from './fallback';
import { slackLimitProblems } from './limit_problems';
import { renderPostable } from './postable.fixtures';
import { unmodeledSlackBlock } from './unmodeled';

const section = (text: string): SlackContainerChildBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

// Each body node renders the next entry of `blocks`.
const dispatcherFor = (
  blocks: ReadonlyArray<readonly SlackBlock[]>
): SlackEnvelopeDispatcher<{ type: string }> => {
  let index = 0;
  return {
    renderText: (node) => node.type,
    renderMarkdown: (node) => node.type,
    renderSlack: () => blocks[index++] ?? [],
  };
};

const render = (blocks: ReadonlyArray<readonly SlackBlock[]>) =>
  renderPostable(
    {
      type: 'composition',
      body: blocks.map((_, index) => ({ type: `n${index}` })),
    },
    dispatcherFor(blocks),
    { heading: false }
  ).blocks;

const charted = (title: string) =>
  slackWithFallback(pie({ title }), [section(`${title} as text`)]);

describe('data_visualization on Slack', () => {
  it('drops a chart past the count with no fallback and only whitespace for a title', () => {
    const blocks = render([
      [pie({ title: 'A' })],
      [pie({ title: 'B' })],
      [pie({ title: ' ' })],
    ]);
    expect(blocks.map((block) => block.type)).toEqual([
      'data_visualization',
      'data_visualization',
    ]);
  });

  it('posts a chart within its limits as it is, without its fallback', () => {
    const chart = line(['Mon', 'Tue'], [{ name: 'Free', values: [1, -2] }], {
      x_label: 'Day',
    });
    const blocks = render([[slackWithFallback(chart, [section('x')])]]);
    expect(blocks).toEqual([chart]);
  });

  it('keeps the first charts of a message and replaces the rest with their fallbacks', () => {
    const blocks = render([[charted('A')], [charted('B')], [charted('C')]]);
    expect(blocks.map((block) => block.type)).toEqual([
      'data_visualization',
      'data_visualization',
      'section',
    ]);
    expect(blocks[2]).toEqual(section('C as text'));
    expect(SLACK_LIMITS.dataVisualizationsPerMessage).toBe(2);
  });

  it('replaces a chart in a container with its fallback', () => {
    const blocks = render([slackContainer('Panel', [charted('A')])]);
    expect(blocks).toEqual([
      {
        type: 'container',
        title: { type: 'plain_text', text: 'Panel', emoji: true },
        child_blocks: [section('A as text')],
      },
    ]);
  });

  it('cuts a long title and axis label, keeping the chart', () => {
    const title = 'T'.repeat(SLACK_LIMITS.dataVisualizationTitleChars + 5);
    const label = 'L'.repeat(SLACK_LIMITS.dataVisualizationAxisLabelChars + 5);
    const [block] = render([
      [
        {
          ...line(['a'], [{ name: 's', values: [1] }], { y_label: label }),
          title,
        },
      ],
    ]);
    expect(block).toMatchObject({
      type: 'data_visualization',
      title: `${'T'.repeat(SLACK_LIMITS.dataVisualizationTitleChars - 1)}…`,
      chart: {
        axis_config: {
          y_label: `${'L'.repeat(SLACK_LIMITS.dataVisualizationAxisLabelChars - 1)}…`,
        },
      },
    });
  });

  it.each([
    [
      'a label past its limit',
      line(['a'.repeat(21)], [{ name: 's', values: [1] }]),
    ],
    [
      'more categories than points allowed',
      line(
        Array.from({ length: 21 }, (_, index) => `c${index}`),
        [{ name: 's', values: Array.from({ length: 21 }, () => 1) }]
      ),
    ],
    [
      'a series missing a point',
      line(['a', 'b'], [{ name: 's', values: [1] }]),
    ],
    [
      'repeated series names',
      line(
        ['a'],
        [
          { name: 's', values: [1] },
          { name: 's', values: [2] },
        ]
      ),
    ],
    [
      'a pie segment of 0',
      pie({ chart: { type: 'pie', segments: [{ label: 'a', value: 0 }] } }),
    ],
    ['a point of NaN', line(['a'], [{ name: 's', values: [Number.NaN] }])],
    [
      'an infinite pie segment',
      pie({
        chart: {
          type: 'pie',
          segments: [{ label: 'a', value: Number.POSITIVE_INFINITY }],
        },
      }),
    ],
  ])('replaces a chart with %s by its fallback', (_label, chart) => {
    expect(render([[slackWithFallback(chart, [section('as text')])]])).toEqual([
      section('as text'),
    ]);
  });

  it('caps a chart that stands in for one past the count per message', () => {
    const blocks = render([
      [charted('A')],
      [charted('B')],
      [slackWithFallback(pie({ title: 'C' }), [charted('D')])],
    ]);
    expect(blocks[2]).toEqual(section('D as text'));
  });

  it('fits the fallback of a chart in a container the renderer built itself', () => {
    const long = 'x'.repeat(SLACK_LIMITS.sectionTextChars + 10);
    const [container] = render([
      [
        {
          type: 'container',
          title: { type: 'plain_text', text: 'Panel' },
          child_blocks: [
            slackWithFallback(pie(), [section(long)]) as SlackBlock,
          ],
        } as SlackBlock,
      ],
    ]);
    expect(container).toMatchObject({ type: 'container' });
  });

  it('fits the fallback of a chart a container child falls back to', () => {
    const long = 'x'.repeat(SLACK_LIMITS.sectionTextChars + 10);
    const empty: SlackBlock = { type: 'table', rows: [] };
    const [container] = render([
      [
        {
          type: 'container',
          title: { type: 'plain_text', text: 'Panel' },
          child_blocks: [
            slackWithFallback(empty, [
              slackWithFallback(pie(), [section(long)]),
            ]),
          ],
        },
      ],
    ]);
    expect(container).toMatchObject({ type: 'container' });
  });

  it('falls back to its title when it carries no fallback', () => {
    expect(
      render([[charted('A')], [charted('B')], [pie({ title: 'C' })]])[2]
    ).toEqual(section('C'));
  });
});

describe('slackLimitProblems for data_visualization', () => {
  it.each([
    [
      [line(['a', 'a'], [{ name: 's', values: [1, 1] }])],
      'blocks[0] (data_visualization) categories repeat a label; Slack requires each to be unique.',
    ],
    [
      [line(['a', 'b'], [{ name: 's', values: [1] }])],
      'blocks[0] (data_visualization) series[0] data does not have one point per category; Slack requires it.',
    ],
    [
      [pie({ chart: { type: 'pie', segments: [{ label: 'a', value: -1 }] } })],
      'blocks[0] (data_visualization) segments[0] value is -1; Slack requires more than 0.',
    ],
    [
      [line(['a'], [{ name: 's', values: [Number.POSITIVE_INFINITY] }])],
      'blocks[0] (data_visualization) series[0] data[0] value is Infinity; Slack requires a finite number.',
    ],
    [
      [pie({ chart: { type: 'pie', segments: [] } })],
      'blocks[0] (data_visualization) segments is empty; Slack requires at least 1.',
    ],
  ])('reports %j', (blocks, problem) => {
    expect(slackLimitProblems({ text: 'T', blocks })).toContain(problem);
  });

  it('reports a wrapped block of its type without reading its chart', () => {
    const type: string = 'data_visualization';
    expect(
      slackLimitProblems({ text: 'T', blocks: [unmodeledSlackBlock({ type })] })
    ).toEqual([
      'blocks[0] (data_visualization) is wrapped in `unmodeledSlackBlock`, but Isomer models `data_visualization` blocks: return it unwrapped so its limits are fitted.',
    ]);
  });

  it('reports a chart inside a container', () => {
    const blocks = [
      {
        type: 'container',
        title: { type: 'plain_text', text: 'P' },
        child_blocks: [pie()],
      },
    ] as unknown as SlackBlock[];
    expect(slackLimitProblems({ text: 'T', blocks })).toContain(
      'blocks[0] (container) child_blocks[0] is a data_visualization; Slack does not accept one inside a container.'
    );
  });
});
