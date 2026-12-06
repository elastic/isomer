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
  type SlackTableCell,
} from './blocks';
import { slackContainer } from './container';
import type { SlackEnvelopeDispatcher } from './envelope';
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

// A header and one row whose cell holds `chars` characters.
const wide = (chars: number): SlackTableBlock => ({
  type: 'table',
  rows: [[raw('H')], [raw('x'.repeat(chars - 1))]],
});

const render = (blocks: readonly SlackBlock[], dataTables?: boolean) =>
  renderPostable(
    { type: 'view', body: [{ type: 'n' }] },
    {
      renderText: ({ type }) => type,
      renderMarkdown: ({ type }) => type,
      renderSlack: () => blocks,
    } satisfies SlackEnvelopeDispatcher<{ type: string }>,
    dataTables === undefined ? {} : { dataTables }
  ).blocks.filter((block) => block.type !== 'section');

const types = (blocks: readonly SlackBlock[]) =>
  blocks.map((block) =>
    block.type === 'container'
      ? `container(${block.child_blocks.map(({ type }) => type).join()})`
      : block.type
  );

describe('tables past the table block with dataTables', () => {
  const tall = grid(SLACK_LIMITS.tableRows + 1, 2);

  it('makes a table past tableRows a data_table, its header the caption', () => {
    expect(render([tall], true)).toEqual([
      {
        type: 'data_table',
        caption: 'H0, H1',
        rows: tall.rows,
        page_size: SLACK_LIMITS.dataTablePageSize,
      },
    ]);
  });

  it('prints the same table as rich text without the option, as before', () => {
    expect(types(render([tall]))).toEqual(['rich_text']);
    expect(render([tall], false)).toEqual(render([tall]));
  });

  it('keeps a table within its limits as a table', () => {
    const table = grid(SLACK_LIMITS.tableRows, 2);
    expect(render([table], true)).toEqual([table]);
  });

  it.each([
    [
      'at the data_table row limit',
      SLACK_LIMITS.dataTableRows,
      1,
      'data_table',
    ],
    ['one row past it', SLACK_LIMITS.dataTableRows + 1, 1, 'rich_text'],
    ['one column past both', 2, SLACK_LIMITS.dataTableColumns + 1, 'rich_text'],
  ])('fits a table %s', (_label, height, width, type) => {
    expect(types(render([grid(height, width)], true))).toEqual([type]);
  });

  it('makes a header cell plain text, fills empty cells and pads short rows', () => {
    const rich: SlackTableCell = {
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_section',
          elements: [{ type: 'text', text: 'Name', style: { bold: true } }],
        },
      ],
    };
    const [block] = render(
      [
        {
          type: 'table',
          rows: [
            [rich, raw('')],
            [raw('a'), raw('')],
            [rich],
            ...Array.from({ length: SLACK_LIMITS.tableRows }, () => [
              raw('b'),
              raw('c'),
            ]),
          ],
          column_settings: [{ align: 'right' }],
        },
      ],
      true
    );
    expect(block?.type).toBe('data_table');
    const { caption, rows } = block as SlackDataTableBlock;
    expect(caption).toBe('Name, —');
    expect(rows.slice(0, 3)).toEqual([
      [raw('Name'), raw('—')],
      [raw('a'), raw('—')],
      [rich, raw('—')],
    ]);
    expect(block).not.toHaveProperty('column_settings');
  });

  it('spends one cell budget across table and data_table blocks', () => {
    const over = wide(SLACK_LIMITS.tableCellCharsPerMessage + 1);
    // The first spends past the table budget, so the small table after it
    // must be a data_table, and a third past what is left prints as rich text.
    expect(
      types(
        render(
          [over, wide(10), wide(SLACK_LIMITS.tableCellCharsPerMessage)],
          true
        )
      )
    ).toEqual(['data_table', 'data_table', 'rich_text']);
  });

  it('keeps a table in a container on the table path', () => {
    expect(
      types(render(slackContainer('Section', [tall, grid(2, 1)]), true))
    ).toEqual(['container(rich_text,table)']);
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

  it('keeps one with dataTables, filling its empty cells', () => {
    expect(render([data], true)).toEqual([
      {
        ...data,
        rows: [data.rows[0], data.rows[1], [raw('—'), data.rows[2]![1]]],
      },
    ]);
  });

  it('makes one a table without dataTables, its numbers as text', () => {
    expect(render([data])).toEqual([asTable]);
  });

  it('makes one a table inside a container', () => {
    expect(render(slackContainer('Section', [data, grid(2, 1)]), true)).toEqual(
      [
        {
          type: 'container',
          title: { type: 'plain_text', text: 'Section', emoji: true },
          child_blocks: [asTable, grid(2, 1)],
        },
      ]
    );
  });

  it('fits one Slack would reject as a table', () => {
    expect(render([{ ...data, rows: [data.rows[0]!] }], true)).toEqual([
      { type: 'table', rows: [data.rows[0]] },
    ]);
  });
});
