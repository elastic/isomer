/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  type DefaultPackTypes,
  definePrimitiveFor,
} from '../../define/primitive_module';
import { md } from '../markdown/builder';
import { createPrimitiveDispatcher } from '../primitive_dispatch';

import type { SlackAssetCollector } from './assets';
import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackDataTableBlock,
  type SlackRichTextBlock,
  type SlackRichTextBlockElement,
  type SlackRichTextInline,
  type SlackRichTextList,
  type SlackRichTextSection,
  type SlackRichTextStyle,
  type SlackTableBlock,
  type SlackTableCell,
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
    { type: 'composition', body: [{ type: 'n' }] },
    {
      renderText: ({ type }) => type,
      renderMarkdown: ({ type }) => type,
      renderSlack: () => blocks,
    } satisfies SlackEnvelopeDispatcher<{ type: string }>,
    options
  ).blocks.filter((block) => block.type !== 'section');

const types = (blocks: readonly SlackBlock[]) => blocks.map(({ type }) => type);

interface SlackPackTypes extends DefaultPackTypes {
  slackBlock: SlackBlock;
  slackCollector: SlackAssetCollector;
}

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

const cell = (text: string) => ({ type: 'raw_text' as const, text });

const tableBlock = (cellChars: number): SlackTableBlock => ({
  type: 'table',
  rows: [[cell('H')], [cell('x'.repeat(cellChars))]],
});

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
      'header',
      'table',
    ]);
    expect(blocks[2]).toMatchObject({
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

describe('the message-wide table cell budget', () => {
  const budget = SLACK_LIMITS.tableCellCharsPerMessage;
  const limit = SLACK_LIMITS.sectionTextChars;
  const text = (value: string, style?: SlackRichTextStyle) => ({
    type: 'text' as const,
    text: value,
    ...(style && { style }),
  });
  const strong = (value: string) => text(value, { bold: true });
  const section = (
    ...elements: SlackRichTextInline[]
  ): SlackRichTextSection => ({ type: 'rich_text_section', elements });
  const rich = (...elements: SlackRichTextBlockElement[]): SlackTableCell => ({
    type: 'rich_text',
    elements,
  });
  const list: SlackRichTextList = {
    type: 'rich_text_list',
    style: 'bullet',
    elements: [section(text('first')), section(text('second'))],
  };
  const quote: SlackRichTextBlockElement = {
    type: 'rich_text_quote',
    elements: [text('quoted')],
  };
  const preformatted: SlackRichTextBlockElement = {
    type: 'rich_text_preformatted',
    elements: [text('code')],
  };
  const inlines: SlackRichTextInline[] = [
    text('run', { code: true }),
    text(' and ', { bold: true }),
    { type: 'link', url: 'https://x.test', text: 'link' },
    { type: 'tag', text: 'tag', color: 'red' },
  ];
  const blank = section(text('\n'));
  const lead = (heading: string) => [strong(heading), text(': ')];

  const render = (tables: SlackTableBlock[]) =>
    renderPostable(
      { type: 'composition', body: tables.map(() => ({ type: 'table' })) },
      dispatcherFor(tables.map((table) => [table]))
    ).blocks.filter((block) => block.type !== 'section');
  // The first table spends the whole budget, so the second degrades.
  const degrade = (rows: SlackTableCell[][]) =>
    render([tableBlock(budget - 1), { type: 'table', rows }]);

  const elementText = (element: SlackRichTextBlockElement): string =>
    element.type === 'rich_text_list'
      ? element.elements.map(elementText).join('')
      : element.elements
          .map((inline) =>
            inline.type === 'link' ? (inline.text ?? inline.url) : inline.text
          )
          .join('');
  const cellTexts = (cell: SlackTableCell): string[] =>
    cell.type === 'raw_text' ? [cell.text] : cell.elements.map(elementText);

  it('prints a blank heading as nothing in a markdown table it turns into rich text', () => {
    interface SheetNode {
      type: 'sheet';
      filler: boolean;
    }
    const sheet = definePrimitiveFor<SlackPackTypes>()<SheetNode>({
      type: 'sheet',
      catalog: {
        type: 'sheet',
        purpose: 'sheet',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'sheet', filler: false },
      },
      examples: [{ type: 'sheet', filler: false }],
      schema: z.object({ type: z.literal('sheet'), filler: z.boolean() }),
      renderers: {
        react: () => null,
        text: () => 'sheet',
        markdown: ({ filler }) =>
          filler
            ? md.table(['H'], [['x'.repeat(budget - 1)]])
            : md.table(['', 'Errors'], [['payments', '3']]),
      },
    });
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: [
          { type: 'sheet', filler: true },
          { type: 'sheet', filler: false },
        ],
      },
      createPrimitiveDispatcher<SheetNode, SlackPackTypes>([sheet])
    );
    expect(blocks.at(-1)).toEqual({
      type: 'rich_text',
      elements: [
        section(text('payments'), text('\n')),
        section(...lead('Errors'), text('3')),
      ],
    });
  });

  it.each<[string, SlackTableCell[][], SlackRichTextBlockElement[]]>([
    [
      'plain cells, rows parted by a blank section',
      [
        [cell('H'), cell('I')],
        [cell('a'), cell('b')],
        [cell('c'), cell('d')],
      ],
      [
        section(...lead('H'), text('a'), text('\n')),
        section(...lead('I'), text('b'), text('\n')),
        blank,
        section(...lead('H'), text('c'), text('\n')),
        section(...lead('I'), text('d')),
      ],
    ],
    [
      'rich inlines in a cell and a heading',
      [
        [rich(section(text('iOS', { code: true })))],
        [rich(section(...inlines))],
      ],
      [
        section(
          text('iOS', { code: true, bold: true }),
          text(': '),
          ...inlines
        ),
      ],
    ],
    [
      'empty and blank headings',
      [
        [cell(''), cell('  '), cell('H')],
        [cell('a'), cell('b'), cell('c')],
      ],
      [
        section(text('a'), text('\n')),
        section(text('b'), text('\n')),
        section(...lead('H'), text('c')),
      ],
    ],
    [
      'a heading with blocks',
      [[rich(list)], [cell('a')]],
      [
        {
          ...list,
          elements: [section(strong('first')), section(strong('second'))],
        },
        section(text('a')),
      ],
    ],
    [
      'sections, a list, a quote, and preformatted text in cells',
      [
        [cell('A'), cell('B')],
        [
          rich(section(text('one')), section(text('two')), list),
          rich(quote, preformatted),
        ],
      ],
      [
        section(...lead('A'), text('one'), text('\n')),
        section(text('two')),
        list,
        section(...lead('B')),
        quote,
        preformatted,
      ],
    ],
    ...[list, quote, preformatted].map(
      (block): [string, SlackTableCell[][], SlackRichTextBlockElement[]] => [
        `rows that end and start with a ${block.type}`,
        [[cell('')], [rich(block)], [rich(block)]],
        [block, blank, block],
      ]
    ),
    [
      'a row wider than the header',
      [[cell('A')], [cell('a'), cell('b')]],
      [section(...lead('A'), text('a'), text('\n')), section(text('b'))],
    ],
    [
      'a row narrower than the header',
      [[cell('A'), cell('B')], [cell('a')]],
      [section(...lead('A'), text('a'), text('\n')), section(...lead('B'))],
    ],
    [
      'a header with no rows',
      [[cell('A'), cell(''), rich(section(text('B', { code: true })))]],
      [
        section(strong('A'), text('\n')),
        section(text('B', { code: true, bold: true })),
      ],
    ],
    [
      'a cell past a section’s limit, split without a break',
      [[cell('H')], [cell('x'.repeat(limit + 2000))]],
      [
        section(...lead('H'), text('x'.repeat(limit - 3))),
        section(text('x'.repeat(2003))),
      ],
    ],
    [
      'a link whole when it would cross a section’s limit',
      [[cell('')], [rich(section(text('x'.repeat(limit - 2)), inlines[2]!))]],
      [section(text('x'.repeat(limit - 2))), section(inlines[2]!)],
    ],
    [
      'every shape at once',
      [
        [cell(''), rich(section(text('K', { code: true })))],
        [cell('row'), rich(quote), cell('extra')],
        [rich(list)],
      ],
      [
        section(text('row'), text('\n')),
        section(text('K', { code: true, bold: true }), text(': ')),
        quote,
        section(text('extra'), text('\n')),
        blank,
        list,
        section(text('K', { code: true, bold: true }), text(': ')),
      ],
    ],
  ])('keeps %s', (_name, rows, elements) => {
    const blocks = degrade(rows);
    expect(blocks.map(({ type }) => type)).toEqual(['table', 'rich_text']);
    const degraded = blocks[1] as SlackRichTextBlock;
    expect(degraded).toEqual({ type: 'rich_text', elements });
    const all = degraded.elements.map(elementText).join('');
    for (const source of rows.flat()) {
      for (const piece of cellTexts(source)) {
        expect(all).toContain(piece.trim());
      }
    }
    for (const element of degraded.elements) {
      if (element.type !== 'rich_text_list') {
        expect(elementText(element).length).toBeLessThanOrEqual(limit);
      }
    }
  });

  const endings = ['\n', '\r\n', '\r', '\u2028', '\u2029'];
  const ending = (value: string): [string, SlackRichTextInline][] => [
    ['text', text(value)],
    ['link text', { type: 'link', url: 'https://x.test', text: value }],
    ['link url', { type: 'link', url: `https://x.test/${value}` }],
    ['tag', { type: 'tag', text: value }],
  ];
  const breakCase = (
    name: string,
    last: SlackRichTextInline[],
    broken: boolean
  ): [string, SlackRichTextInline[], boolean] => [name, last, broken];

  it.each([
    ...endings.flatMap((end) =>
      ending(`a${end}`).map(([type, inline]) =>
        breakCase(`a ${type} ending in ${JSON.stringify(end)}`, [inline], false)
      )
    ),
    ...ending('a').map(([type, inline]) =>
      breakCase(`a ${type} ending in text`, [inline], true)
    ),
    breakCase('an empty run after a line end', [text('a\n'), text('')], false),
  ])(
    'breaks a section before the next only when %s does not end its line',
    (_name, last, broken) => {
      expect(
        degrade([
          [cell(''), cell('')],
          [rich(section(...last)), cell('b')],
        ]).at(-1)
      ).toEqual({
        type: 'rich_text',
        elements: [
          section(...last, ...(broken ? [text('\n')] : [])),
          section(text('b')),
        ],
      });
    }
  );

  const over = 'y'.repeat(limit * 2 + 5);
  const cluster = `e${'\u0301'.repeat(limit + 5)}`;
  it('reads the long cluster as one grapheme', () => {
    const graphemes = new Intl.Segmenter(undefined, {
      granularity: 'grapheme',
    }).segment(cluster);
    expect([...graphemes]).toHaveLength(1);
  });
  it.each<[string, SlackRichTextInline]>([
    ['a text run', text(over, { italic: true })],
    ['a link label', { type: 'link', url: 'https://x.test', text: over }],
    ['a link URL', { type: 'link', url: `https://x.test/${over}` }],
    ['a tag', { type: 'tag', text: over, color: 'red' }],
    ['one grapheme', text(cluster)],
  ])(
    'splits %s past a section’s limit into inlines of its own type',
    (_name, inline) => {
      const [, degraded] = degrade([
        [cell('')],
        [rich(section(text('a'), inline, text('b')))],
      ]);
      const { elements } = degraded as SlackRichTextBlock;
      const whole = elementText(section(inline));
      expect(elements.map(elementText).join('')).toBe(`a${whole}b`);
      const pieces = elements.flatMap((element) => {
        expect(element.type).toBe('rich_text_section');
        expect(elementText(element).length).toBeLessThanOrEqual(limit);
        return (element as SlackRichTextSection).elements;
      });
      for (const piece of pieces.slice(1, -1)) {
        expect({ ...piece, text: undefined }).toEqual({
          ...inline,
          text: undefined,
        });
      }
    }
  );

  const grid = (height: number, width: number): SlackTableBlock => ({
    type: 'table',
    rows: Array.from({ length: height }, () =>
      Array.from({ length: width }, () => cell('c'))
    ),
  });
  it.each([
    ['keeps a table at the row limit', SLACK_LIMITS.tableRows, 1, 'table'],
    [
      'degrades a table one row past',
      SLACK_LIMITS.tableRows + 1,
      1,
      'rich_text',
    ],
    [
      'keeps a table at the column limit',
      2,
      SLACK_LIMITS.tableColumns,
      'table',
    ],
    [
      'degrades a table one column past',
      2,
      SLACK_LIMITS.tableColumns + 1,
      'rich_text',
    ],
  ])('%s', (_name, height, width, type) => {
    expect(render([grid(height, width)]).map((block) => block.type)).toEqual([
      type,
    ]);
  });

  it.each<[string, SlackTableCell[][], SlackRichTextBlockElement[]]>([
    ['an empty table', [], []],
    ['a table of empty rows', [[], []], []],
    ['a header with empty cells and no rows', [[cell(''), rich()], []], []],
    [
      'empty rows after the header',
      [[cell('H')], [], [cell('a')], []],
      [section(...lead('H'), text('a'))],
    ],
    [
      'only empty rows after the header',
      [[cell('H')], []],
      [section(strong('H'))],
    ],
    [
      'an empty header and empty elements in a cell',
      [[], [rich(section(), quote, { ...list, elements: [] })]],
      [quote],
    ],
    [
      'empty rows, cells, and elements mixed',
      [[cell('H'), cell('')], [], [rich(section()), cell('b')], [cell('c')]],
      [
        section(...lead('H'), text('\n')),
        section(text('b'), text('\n')),
        blank,
        section(...lead('H'), text('c')),
      ],
    ],
  ])('sends %s through the fallback', (_name, rows, elements) => {
    expect(render([{ type: 'table', rows }])).toEqual(
      elements.length === 0 ? [] : [{ type: 'rich_text', elements }]
    );
  });

  it.each([
    ['keeps tables that fit exactly', [4999, 4999], ['table', 'table']],
    ['degrades the table one past', [4999, 5000], ['table', 'rich_text']],
    ['degrades one table alone over', [budget], ['rich_text']],
    [
      'keeps a later table that fits what is left',
      [5999, 5999, 3999],
      ['table', 'rich_text', 'table'],
    ],
  ])('%s', (_name, sizes, types) => {
    const tables = sizes.map(tableBlock);
    const blocks = render(tables);
    expect(blocks.map(({ type }) => type)).toEqual(types);
    blocks.forEach((block, index) => {
      if (block.type === 'table') {
        expect(block).toBe(tables[index]);
      }
    });
  });
});
