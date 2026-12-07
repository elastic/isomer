/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackDataTableBlock,
  type SlackTableBlock,
} from './blocks';
import { slackContainer } from './container';
import type { SlackEnvelopeDispatcher, SlackEnvelopeOptions } from './envelope';
import { slackWithFallback } from './fallback';
import { renderPostable } from './postable.fixtures';

const raw = (text: string) => ({ type: 'raw_text' as const, text });

const grid = (height: number, width: number, text = 'c'): SlackTableBlock => ({
  type: 'table',
  rows: Array.from({ length: height }, (_, row) =>
    Array.from({ length: width }, (_, column) =>
      raw(row === 0 ? `H${column}` : text)
    )
  ),
});

const render = (
  blocks: readonly SlackBlock[],
  options?: SlackEnvelopeOptions
) =>
  renderPostable(
    { type: 'view', body: [{ type: 'n' }] },
    {
      renderText: ({ type }) => type,
      renderMarkdown: ({ type }) => type,
      renderSlack: () => blocks,
    } satisfies SlackEnvelopeDispatcher<{ type: string }>,
    options
  ).blocks.filter((block) => block.type !== 'section');

const types = (blocks: readonly SlackBlock[]) => blocks.map(({ type }) => type);

describe('tables past the table block', () => {
  it('prints one past tableRows as rich text, never as a data_table', () => {
    expect(types(render([grid(SLACK_LIMITS.tableRows + 1, 2)]))).toEqual([
      'rich_text',
    ]);
  });
});

describe('data_table blocks a renderer returns', () => {
  const data: SlackDataTableBlock = {
    type: 'data_table',
    caption: 'Errors by service',
    page_size: 10,
    row_header_column_index: 0,
    rows: [
      [raw('Service'), raw('Errors')],
      [raw('payments'), { type: 'raw_number', value: 3, text: '3' }],
      [raw(''), { type: 'raw_number', value: 12 }],
    ],
  };
  const asTable: SlackTableBlock = {
    type: 'table',
    rows: [
      [raw('Service'), raw('Errors')],
      [raw('payments'), raw('3')],
      [raw('—'), raw('12')],
    ],
  };
  const carried: SlackTableBlock = { type: 'table', rows: [[raw('Carried')]] };

  it('keeps one, filling its empty cells', () => {
    expect(render([data])).toEqual([
      {
        ...data,
        rows: [data.rows[0], data.rows[1], [raw('—'), data.rows[2]![1]]],
      },
    ]);
  });

  it('makes one a table inside a container, its numbers as text', () => {
    expect(render(slackContainer('Section', [data, grid(2, 1)]))).toEqual([
      {
        type: 'container',
        title: { type: 'plain_text', text: 'Section', emoji: true },
        child_blocks: [asTable, grid(2, 1)],
      },
    ]);
  });

  it('fits one Slack would reject as a table', () => {
    expect(render([{ ...data, rows: [data.rows[0]!] }])).toEqual([
      { type: 'table', rows: [data.rows[0]] },
    ]);
  });

  it('swaps in the fallback it carries, inside a container or past a limit', () => {
    const withFallback = slackWithFallback(data, [carried]);
    expect(types(render([withFallback]))).toEqual(['data_table']);
    expect(render(slackContainer('Section', [withFallback]))).toEqual([
      expect.objectContaining({ child_blocks: [carried] }),
    ]);
    expect(
      render([slackWithFallback({ ...data, page_size: 0 }, [carried])])
    ).toEqual([carried]);
  });

  it('swaps in its fallback past what the message has left of the cell budget', () => {
    const sized = (chars: number) =>
      slackWithFallback(
        { ...data, rows: [[raw('H')], [raw('x'.repeat(chars - 1))]] },
        [carried]
      );
    // 9,990 + 10,100 is past the data_table budget; 9,990 + 7 is within the table one.
    expect(render([sized(9_990), sized(10_100)])).toEqual([
      expect.objectContaining({ type: 'data_table' }),
      carried,
    ]);
  });

  it('fits the fallback it swaps in past the cell budget, and counts it toward the message', () => {
    const chart = slackWithFallback<SlackBlock>(
      {
        type: 'data_visualization',
        title: 'Errors',
        chart: { type: 'pie', segments: [{ label: 'a', value: 1 }] },
      },
      [carried]
    );
    const header: SlackBlock = {
      type: 'header',
      text: {
        type: 'plain_text',
        text: 'h'.repeat(SLACK_LIMITS.headerTextChars + 1),
      },
    };
    const over = slackWithFallback(
      {
        ...data,
        rows: [
          [raw('H')],
          [raw('x'.repeat(SLACK_LIMITS.dataTableCellCharsPerMessage))],
        ],
      },
      [header, chart]
    );
    const blocks = render([chart, chart, over]);
    expect(types(blocks)).toEqual([
      'data_visualization',
      'data_visualization',
      'divider',
      'header',
      'table',
    ]);
    expect(blocks[3]).toMatchObject({
      text: { text: `${'h'.repeat(SLACK_LIMITS.headerTextChars - 1)}…` },
    });
  });

  it('counts a chart in that fallback where the data_table was', () => {
    const chart = slackWithFallback<SlackBlock>(
      {
        type: 'data_visualization',
        title: 'Errors',
        chart: { type: 'pie', segments: [{ label: 'a', value: 1 }] },
      },
      [carried]
    );
    const over = slackWithFallback(
      {
        ...data,
        rows: [
          [raw('H')],
          [raw('x'.repeat(SLACK_LIMITS.dataTableCellCharsPerMessage))],
        ],
      },
      [chart]
    );
    expect(types(render([over, chart, chart]))).toEqual([
      'data_visualization',
      'data_visualization',
      'table',
    ]);
  });

  it('posts the table it carries with nativeBlocks: false', () => {
    const withTable = slackWithFallback(data, [asTable]);
    expect(render([withTable], { nativeBlocks: false })).toEqual([asTable]);
    expect(render([withTable])).toEqual([
      expect.objectContaining({ type: 'data_table' }),
    ]);
  });
});
