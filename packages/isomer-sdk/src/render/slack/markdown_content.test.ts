/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { md, serializeMarkdown } from '../markdown/builder';
import { SAFE_INPUTS } from '../markdown/safe_inputs.fixtures';

import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackRichTextBlockElement,
  type SlackRichTextInline,
} from './blocks';
import { slackLimitProblems } from './limit_problems';
import {
  gfmToSlackBlocks,
  markdownContentToSlackBlocks,
} from './markdown_content';

const runs = (inlines: readonly SlackRichTextInline[]): string =>
  inlines
    .map((run) => {
      const text = run.type === 'link' ? (run.text ?? run.url) : run.text;
      const style = Object.keys(run.style ?? {}).join();
      return style ? `[${style}:${text}]` : text;
    })
    .join('');

// An element as its type, `|` when bordered, and its runs, a styled run as
// `[style:text]`; list items are joined with ` / `.
const element = (item: SlackRichTextBlockElement): string =>
  `${item.type.replace('rich_text_', '')}${'border' in item && item.border ? '|' : ''}: ${
    item.type === 'rich_text_list'
      ? item.elements.map(({ elements }) => runs(elements)).join(' / ')
      : runs(item.elements)
  }`;

const outline = (blocks: readonly SlackBlock[]): string[] =>
  blocks.flatMap((block) => {
    switch (block.type) {
      case 'rich_text':
        return block.elements.map(element);
      case 'section':
        return [`section: ${block.text?.text}`];
      case 'table':
        return [
          `table: ${block.rows
            .map((row) =>
              row
                .map((cell) =>
                  cell.type === 'raw_text'
                    ? cell.text
                    : cell.elements.map(element).join()
                )
                .join(' | ')
            )
            .join(' / ')}`,
        ];
      default:
        return [block.type];
    }
  });

describe('markdownContentToSlackBlocks', () => {
  it('keeps text literal and carries formatting, nested at any depth, as styles', () => {
    expect(
      markdownContentToSlackBlocks(
        md.paragraph(
          '_y_ *x* <b> & ',
          md.strong(md.emphasis(md.strong('deep'), ' ', md.code('a**b')))
        )
      )
    ).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [
              { type: 'text', text: '_y_ *x* <b> & ' },
              {
                type: 'text',
                text: 'deep',
                style: { bold: true, italic: true },
              },
              { type: 'text', text: ' ', style: { bold: true, italic: true } },
              {
                type: 'text',
                text: 'a**b',
                style: { bold: true, italic: true, code: true },
              },
            ],
          },
        ],
      },
    ]);
  });

  it('links a safe destination, and an image to its source', () => {
    const [block] = markdownContentToSlackBlocks(
      md.paragraph(
        md.link(['a ', md.strong('b')], 'https://a.b'),
        md.link('', 'https://c.d'),
        md.image('alt', 'https://e.f/i.png'),
        md.image('data', 'data:image/png;base64,AA')
      )
    );
    expect(block).toEqual({
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_section',
          elements: [
            { type: 'link', url: 'https://a.b', text: 'a ' },
            {
              type: 'link',
              url: 'https://a.b',
              text: 'b',
              style: { bold: true },
            },
            { type: 'link', url: 'https://c.d' },
            { type: 'link', url: 'https://e.f/i.png', text: 'alt' },
            { type: 'text', text: 'data' },
          ],
        },
      ],
    });
  });

  it.each([
    [
      "[Open](https://k.example.com/d?_a=(esql:'FROM'))",
      'https://k.example.com/d?_a=(esql:%27FROM%27)',
    ],
    [
      '[Open](<https://k.example.com/x?q=a b>)',
      'https://k.example.com/x?q=a%20b',
    ],
    [
      '[Open](<https://k.example.com/a "b">)',
      'https://k.example.com/a%20%22b%22',
    ],
  ])('links authored %s with its quotes and spaces encoded', (source, url) => {
    expect(markdownContentToSlackBlocks(md.authored(source))).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [{ type: 'link', url, text: 'Open' }],
          },
        ],
      },
    ]);
  });

  it.each([
    'javascript:alert(1)',
    '#',
    '/path',
    './a',
    '//host/a',
    'https:/a',
    'https://',
    'http://?q=1',
    'https:///path',
    'mailto:',
  ])('keeps the styled label of a link to %s', (href) => {
    expect(
      markdownContentToSlackBlocks(
        md.paragraph(
          md.link(['a ', md.strong('b')], href),
          md.link('', href),
          md.image('alt', '/i.png')
        )
      )
    ).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [
              { type: 'text', text: 'a ' },
              { type: 'text', text: 'b', style: { bold: true } },
              { type: 'text', text: 'alt' },
            ],
          },
        ],
      },
    ]);
  });

  it('resolves a relative link against baseUrl, but not an image or a blocked link', () => {
    const baseUrl = 'https://kibana.example/s/team/';
    expect(
      markdownContentToSlackBlocks(
        md.paragraph(
          md.link(['a ', md.strong('b')], 'app/discover'),
          md.link('blocked', 'javascript:alert(1)'),
          md.image('alt', '/i.png')
        ),
        { baseUrl }
      )
    ).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [
              {
                type: 'link',
                url: 'https://kibana.example/s/team/app/discover',
                text: 'a ',
              },
              {
                type: 'link',
                url: 'https://kibana.example/s/team/app/discover',
                text: 'b',
                style: { bold: true },
              },
              { type: 'text', text: 'blocked' },
              { type: 'text', text: 'alt' },
            ],
          },
        ],
      },
    ]);
  });

  it('resolves authored and reference links against baseUrl', () => {
    const blocks = markdownContentToSlackBlocks(
      md.authored(
        '[a](/app/a) and [b][ref] in a table\n\n| [c](../c) |\n| - |\n\n[ref]: /app/b'
      ),
      { baseUrl: 'https://kibana.example/s/team/app' }
    );
    expect(JSON.stringify(blocks).match(/"url":"[^"]+"/g)).toEqual([
      '"url":"https://kibana.example/app/a"',
      '"url":"https://kibana.example/app/b"',
      '"url":"https://kibana.example/s/c"',
    ]);
  });

  it('throws for a baseUrl that is not an absolute http URL', () => {
    expect(() =>
      markdownContentToSlackBlocks(md.paragraph('x'), { baseUrl: '/app' })
    ).toThrow(expect.objectContaining({ code: 'INVALID_BASE_URL' }));
  });

  it('links an absolute URL, mailto included, and a table cell only to one', () => {
    const [paragraph, table] = markdownContentToSlackBlocks([
      md.paragraph(
        md.link(md.emphasis('a'), 'mailto:a@b.c'),
        md.link('b', 'http://a.b')
      ),
      md.table(['h'], [[md.link('x', '/path')]]),
    ]);
    expect(paragraph).toEqual({
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_section',
          elements: [
            {
              type: 'link',
              url: 'mailto:a@b.c',
              text: 'a',
              style: { italic: true },
            },
            { type: 'link', url: 'http://a.b', text: 'b' },
          ],
        },
      ],
    });
    expect(table).toMatchObject({
      rows: [
        [{ type: 'raw_text', text: 'h' }],
        [{ type: 'raw_text', text: 'x' }],
      ],
    });
  });

  it('shares one rich_text block across a run and splits it at a table', () => {
    const blocks = markdownContentToSlackBlocks([
      md.heading(2, 'Title'),
      md.paragraph('one'),
      md.table(['h', md.strong('b')], [['1', md.code('2')]]),
      md.codeBlock('```\ninner', 'ts'),
    ]);
    expect(blocks).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [
              { type: 'text', text: 'Title', style: { bold: true } },
              { type: 'text', text: '\n' },
            ],
          },
          {
            type: 'rich_text_section',
            elements: [{ type: 'text', text: 'one' }],
          },
        ],
      },
      {
        type: 'table',
        rows: [
          [
            { type: 'raw_text', text: 'h' },
            {
              type: 'rich_text',
              elements: [
                {
                  type: 'rich_text_section',
                  elements: [
                    { type: 'text', text: 'b', style: { bold: true } },
                  ],
                },
              ],
            },
          ],
          [
            { type: 'raw_text', text: '1' },
            {
              type: 'rich_text',
              elements: [
                {
                  type: 'rich_text_section',
                  elements: [
                    { type: 'text', text: '2', style: { code: true } },
                  ],
                },
              ],
            },
          ],
        ],
        column_settings: [
          { align: 'left', is_wrapped: true },
          { align: 'left', is_wrapped: true },
        ],
      },
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_preformatted',
            elements: [{ type: 'text', text: '```\ninner' }],
          },
        ],
      },
    ]);
  });

  it.each(SAFE_INPUTS)(
    'keeps %j exact in rich text, never on the string path',
    (input) => {
      const expected = input.replace(/\r\n|[\n\r\u2028\u2029]/g, ' ');
      const blocks = markdownContentToSlackBlocks([
        md.paragraph(input),
        md.paragraph(md.strong(input)),
        md.list([input]),
        md.blockquote(md.paragraph(input)),
        md.table(['h'], [[input]]),
      ]);
      expect(blocks.some((block) => block.type === 'section')).toBe(false);
      const [richText, table] = blocks;
      if (richText?.type !== 'rich_text' || table?.type !== 'table') {
        throw new Error('expected rich text then a table');
      }
      const texts = richText.elements.map((element) =>
        (element.type === 'rich_text_list'
          ? element.elements.flatMap((item) => item.elements)
          : element.elements
        )
          .map((inline) =>
            inline.type === 'link' ? (inline.text ?? inline.url) : inline.text
          )
          .join('')
          .replace(/\n$/, '')
      );
      expect(texts).toEqual([expected, expected, expected, expected]);
      expect(table.rows[1]).toEqual([{ type: 'raw_text', text: expected }]);
    }
  );

  it('quotes one level, a hard break as a line break', () => {
    expect(
      outline(
        markdownContentToSlackBlocks(
          md.blockquote(
            md.paragraph('> a', md.break(), md.strong('b')),
            md.heading(2, '# c'),
            md.blockquote(md.paragraph('d'))
          )
        )
      )
    ).toEqual(['quote: > a\n[bold:b]\n[bold:# c]\nd']);
  });

  it('keeps a quote holding code, a list, or a table on the tree, bordered', () => {
    expect(
      outline(
        markdownContentToSlackBlocks(
          md.blockquote(
            md.paragraph('a'),
            md.codeBlock('*x*'),
            md.list(['c']),
            md.table(['h'], [['1']]),
            md.blockquote(md.paragraph('d'))
          )
        )
      )
    ).toEqual([
      'quote: a',
      'preformatted|: *x*',
      'list|: c',
      'table: h / 1',
      'quote: d',
    ]);
  });

  it('reads a quote in a list item as the item content', () => {
    expect(
      outline(
        markdownContentToSlackBlocks(
          md.list([
            [
              md.paragraph('i'),
              md.blockquote(md.paragraph('q', md.break(), 'r'), md.list(['n'])),
            ],
          ])
        )
      )
    ).toEqual(['list: i\nq\nr', 'list: n']);
  });

  it('quotes Markdown printed as written, its code and lists bordered', () => {
    expect(
      outline(
        markdownContentToSlackBlocks(
          md.blockquote(
            md.authored('**e**\n\nf\n\n```\n*g*\n```'),
            md.list([[md.paragraph('h'), md.table(['i'], [])]])
          )
        )
      )
    ).toEqual([
      'quote: [bold:e]\nf',
      'preformatted|: *g*',
      'list|: h',
      'table: i',
    ]);
  });

  it('lifts a table out of a list item and resumes the list after it', () => {
    expect(
      outline(
        markdownContentToSlackBlocks([
          md.list([
            [
              md.paragraph('a', md.break(), 'b'),
              md.blockquote(md.paragraph('q')),
              md.table(['h'], []),
            ],
          ]),
          md.list([md.paragraph('c', md.break(), 'd'), md.authored('x')]),
        ])
      )
    ).toEqual(['list: a\nb\nq', 'table: h', 'list: c\nd / x']);
  });

  it('links only an absolute URL in quotes, list items, and multi-run cells', () => {
    const payload = JSON.stringify(
      markdownContentToSlackBlocks([
        md.blockquote(
          md.paragraph(
            md.link('a', '/p'),
            md.break(),
            md.link('b', 'https://b.c')
          ),
          md.list([[md.paragraph(md.link('c', './c'))]]),
          md.authored('[d](/d) [e](https://e.f)')
        ),
        md.list([
          [
            md.paragraph('i'),
            md.blockquote(md.paragraph(md.image('g', '/g.png'))),
          ],
        ]),
        md.table(['h'], [[[md.link('x', '#'), md.link('y', 'https://y.z')]]]),
      ])
    );
    expect(
      [...payload.matchAll(/"url":"([^"]*)"|<([^|>]*)\|/g)].map(
        ([, url, mrkdwn]) => url ?? mrkdwn
      )
    ).toEqual(['https://b.c', 'https://e.f', 'https://y.z']);
    for (const label of ['"a"', '"c"', '"d"', '"g"', '"x"']) {
      expect(payload).toContain(label);
    }
  });

  it('carries a multi-run table cell and the label forms as styles', () => {
    expect(
      outline(
        markdownContentToSlackBlocks([
          md.paragraph(md.strong('LABEL')),
          md.paragraph(md.strong('Key'), ': value'),
          md.table(
            ['h', 'i'],
            [
              [
                ['a', md.strong('b')],
                ['c', 'd'],
              ],
            ]
          ),
        ])
      )
    ).toEqual([
      'section: [bold:LABEL]\n',
      'section: [bold:Key]: value',
      'table: h | i / section: a[bold:b] | cd',
    ]);
  });

  // Slack's section text maximum is 3000: https://docs.slack.dev/reference/block-kit/blocks/section-block
  it('splits a section past the section text budget, keeping all of it', () => {
    const blocks = markdownContentToSlackBlocks(
      md.paragraph('a'.repeat(3000), md.strong('b'))
    );
    expect(outline(blocks)).toEqual([
      `section: ${'a'.repeat(3000)}`,
      'section: [bold:b]',
    ]);
    expect(slackLimitProblems({ text: 't', blocks })).toEqual([]);
  });

  it('splits code and a quote past the budget, keeping all of them', () => {
    const blocks = markdownContentToSlackBlocks([
      md.codeBlock('c'.repeat(3001)),
      md.blockquote(md.paragraph('q'.repeat(3001))),
    ]);
    expect(outline(blocks)).toEqual([
      `preformatted: ${'c'.repeat(3000)}`,
      'preformatted: c',
      `quote: ${'q'.repeat(3000)}`,
      'quote: q',
    ]);
    expect(slackLimitProblems({ text: 't', blocks })).toEqual([]);
  });

  it('keeps a long list item and table cell whole, which Slack does not cap', () => {
    const long = 'l'.repeat(3001);
    const blocks = markdownContentToSlackBlocks([
      md.list([long]),
      md.table(['h'], [[md.strong(long)]]),
    ]);
    expect(outline(blocks)).toEqual([
      `list: ${long}`,
      `table: h / section: [bold:${long}]`,
    ]);
    expect(slackLimitProblems({ text: 't', blocks })).toEqual([]);
  });

  it('keeps a full section and its line break within the budget', () => {
    const [block] = markdownContentToSlackBlocks([
      md.paragraph('a'.repeat(SLACK_LIMITS.sectionTextChars)),
      md.paragraph('b'),
    ]);
    if (block?.type !== 'rich_text') {
      throw new Error('expected rich text');
    }
    const [first] = block.elements;
    const length =
      first?.type === 'rich_text_section'
        ? first.elements
            .map((inline) =>
              inline.type === 'link' ? (inline.text ?? inline.url) : inline.text
            )
            .join('').length
        : 0;
    expect(length).toBe(SLACK_LIMITS.sectionTextChars);
  });

  it('bolds a heading inside a list item as it does at the top level', () => {
    const [block] = markdownContentToSlackBlocks(md.list([md.heading(3, 'h')]));
    expect(block).toMatchObject({
      elements: [
        { elements: [{ elements: [{ text: 'h', style: { bold: true } }] }] },
      ],
    });
  });

  it('numbers a list authored from 0 from 1, sending no negative offset', () => {
    const [block] = markdownContentToSlackBlocks(
      md.list(['a'], { ordered: true, start: 0 })
    );
    expect(block).toMatchObject({ elements: [{ style: 'ordered' }] });
    expect(JSON.stringify(block)).not.toContain('offset');
  });

  it('splits at a grapheme, moving a link that does not fit whole to the next section', () => {
    const budget = SLACK_LIMITS.sectionTextChars;
    const [styled] = markdownContentToSlackBlocks(
      md.paragraph('a'.repeat(budget - 1), md.strong('bc'))
    );
    expect(styled).toMatchObject({
      elements: [
        { elements: [{}, { text: 'b', style: { bold: true } }] },
        { elements: [{ text: 'c', style: { bold: true } }] },
      ],
    });
    const [bare] = markdownContentToSlackBlocks(
      md.paragraph('a'.repeat(budget - 1), md.link('', 'https://a.b'))
    );
    expect(bare).toMatchObject({
      elements: [
        { elements: [{ text: 'a'.repeat(budget - 1) }] },
        { elements: [{ type: 'link', url: 'https://a.b' }] },
      ],
    });
  });

  it('keeps list item content in source order around a nested list', () => {
    const [block] = markdownContentToSlackBlocks(
      md.list([
        [md.paragraph('before'), md.list(['inner']), md.paragraph('after')],
        'next',
      ])
    );
    expect(block).toMatchObject({
      elements: [
        {
          type: 'rich_text_list',
          elements: [{ elements: [{ text: 'before' }] }],
        },
        { type: 'rich_text_list', indent: 1 },
        { type: 'rich_text_section', elements: [{ text: 'after' }] },
        {
          type: 'rich_text_list',
          elements: [{ elements: [{ text: 'next' }] }],
        },
      ],
    });
  });

  it('gives no number to an item holding only a nested list', () => {
    const [block] = markdownContentToSlackBlocks(
      md.list([md.list(['inner']), 'next'], { ordered: true })
    );
    expect(block).toMatchObject({
      elements: [
        { style: 'bullet', indent: 1 },
        { style: 'ordered', elements: [{ elements: [{ text: 'next' }] }] },
      ],
    });
    expect(block).not.toMatchObject({ elements: [{}, { offset: 1 }] });
  });

  it('prints a list item holding only a table as the table', () => {
    expect(
      outline(
        markdownContentToSlackBlocks(
          md.list([[md.table(['A', 'B'], [['1', '2']])]])
        )
      )
    ).toEqual(['table: A | B / 1 | 2']);
  });

  it('prints nothing for a table with no columns', () => {
    expect(markdownContentToSlackBlocks(md.table([], []))).toEqual([]);
  });

  it("gives every row the header's width, as GFM reads a table", () => {
    const cell = (text: string) => ({ type: 'raw_text', text });
    expect(gfmToSlackBlocks('|a|b|\n|-|-|\n|1|\n|1|2|3|4|')).toEqual([
      {
        type: 'table',
        rows: [
          [cell('a'), cell('b')],
          [cell('1'), cell('—')],
          [cell('1'), cell('2')],
        ],
        column_settings: [
          { align: 'left', is_wrapped: true },
          { align: 'left', is_wrapped: true },
        ],
      },
    ]);
    expect(markdownContentToSlackBlocks(md.table(['a'], [[]]))).toEqual([
      {
        type: 'table',
        rows: [[cell('a')], [cell('—')]],
        column_settings: [{ align: 'left', is_wrapped: true }],
      },
    ]);
  });

  it('caps list indent at the Slack maximum and keeps every item', () => {
    const depth = SLACK_LIMITS.richTextListMaxIndent + 3;
    let nested = md.list([`d${depth}`]);
    for (let level = depth - 1; level >= 0; level -= 1) {
      nested = md.list([[md.paragraph(`d${level}`), nested]]);
    }
    const [block] = markdownContentToSlackBlocks(nested);
    if (block?.type !== 'rich_text') {
      throw new Error('expected rich text');
    }
    const lists = block.elements.filter(
      (element) => element.type === 'rich_text_list'
    );
    expect(
      lists.every(
        (list) => (list.indent ?? 0) <= SLACK_LIMITS.richTextListMaxIndent
      )
    ).toBe(true);
    expect(lists.map((list) => list.indent ?? 0)).toContain(
      SLACK_LIMITS.richTextListMaxIndent
    );
    const texts = JSON.stringify(block);
    for (let level = 0; level <= depth; level += 1) {
      expect(texts).toContain(`"d${level}"`);
    }
  });

  // Slack allows 100 rows of 20 cells: https://docs.slack.dev/reference/block-kit/blocks/table-block
  it('keeps a table at the row and column limits', () => {
    const columns = Array.from({ length: 20 }, (_, index) => `c${index}`);
    const rows = Array.from({ length: 99 }, (_, index) =>
      columns.map(() => String(index))
    );
    const [table, ...rest] = markdownContentToSlackBlocks(
      md.table(columns, rows)
    );
    expect(rest).toEqual([]);
    if (table?.type !== 'table') {
      throw new Error('expected a table');
    }
    expect(table.rows).toHaveLength(100);
    expect(table.rows.every((row) => row.length === 20)).toBe(true);
    expect(table.column_settings).toHaveLength(20);
  });

  it.each([
    ['column', 21, 99],
    ['row', 20, 100],
  ])(
    'prints every cell of a table one %s past the limits as rich text',
    (_, width, bodyRows) => {
      const columns = Array.from({ length: width }, (__, index) => `c${index}`);
      const rows = Array.from({ length: bodyRows }, (__, row) =>
        columns.map((___, column) => `r${row}c${column}`)
      );
      const blocks = markdownContentToSlackBlocks(md.table(columns, rows));
      expect(blocks.map(({ type }) => type)).toEqual(['rich_text']);
      const text = JSON.stringify(blocks);
      for (const [row, cells] of rows.entries()) {
        for (const column of cells.keys()) {
          expect(text).toContain(`"r${row}c${column}"`);
        }
      }
      expect(text).toContain(`"c${width - 1}"`);
      expect(slackLimitProblems({ text: 't', blocks })).toEqual([]);
    }
  );

  it('drops an empty paragraph or code block', () => {
    expect(
      markdownContentToSlackBlocks([md.paragraph(''), md.codeBlock('')])
    ).toEqual([]);
  });

  it('indents a nested list and resumes the outer list at its next number', () => {
    const [block] = markdownContentToSlackBlocks(
      md.list(
        [[md.paragraph('a'), md.paragraph('a2'), md.list(['a.i'])], 'b'],
        { ordered: true, start: 3 }
      )
    );
    expect(block).toEqual({
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_list',
          style: 'ordered',
          offset: 2,
          elements: [
            {
              type: 'rich_text_section',
              elements: [
                { type: 'text', text: 'a' },
                { type: 'text', text: '\n' },
                { type: 'text', text: 'a2' },
              ],
            },
          ],
        },
        {
          type: 'rich_text_list',
          style: 'bullet',
          indent: 1,
          elements: [
            {
              type: 'rich_text_section',
              elements: [{ type: 'text', text: 'a.i' }],
            },
          ],
        },
        {
          type: 'rich_text_list',
          style: 'ordered',
          offset: 3,
          elements: [
            {
              type: 'rich_text_section',
              elements: [{ type: 'text', text: 'b' }],
            },
          ],
        },
      ],
    });
  });

  it('reads Markdown printed as written, and a block holding it, as GFM', () => {
    expect(
      outline(
        markdownContentToSlackBlocks([
          md.paragraph('built'),
          md.list([md.authored('**legacy**'), 'x']),
          md.authored('_authored_'),
        ])
      )
    ).toEqual([
      'section: built',
      'list: [bold:legacy] / x',
      'section: [italic:authored]',
    ]);
  });
});

describe('gfmToSlackBlocks', () => {
  it.each<[string, string, string[]]>([
    [
      'nests strong in emphasis',
      '***a** b*',
      ['section: [italic,bold:a][italic: b]'],
    ],
    [
      'nests emphasis of one delimiter',
      '*a *b* c*',
      ['section: [italic:a ][italic:b][italic: c]'],
    ],
    [
      'keeps an intraword underscore',
      'snake_case_name',
      ['section: snake_case_name'],
    ],
    ['reads a tilde fence', '~~~\n*x*\n~~~', ['preformatted: *x*']],
    ['reads indented code', '    *x*', ['preformatted: *x*']],
    ['continues a quote lazily', '> a\nb', ['quote: a\nb']],
    [
      'keeps a backslash before a heading',
      'a\\\n# h',
      ['section: a\\\n', 'section: [bold:h]'],
    ],
    [
      'keeps a backslash before a list',
      'a\\\n- b',
      ['section: a\\', 'list: b'],
    ],
    [
      'keeps a backslash before a fence',
      'a\\\n```\nc\n```',
      ['section: a\\', 'preformatted: c'],
    ],
    [
      'reads a quote and a fence in list items',
      '- a\n  > q\n- b\n  ```\n  c\n  ```',
      ['list: a\nq / b\n[code:c]'],
    ],
    [
      'resolves escapes and references',
      '\\*a\\* &#42; &amp;',
      ['section: *a* * &'],
    ],
    [
      'prints a thematic break as a divider',
      'a\n\n---\n\nb',
      ['section: a', 'divider', 'section: b'],
    ],
    ['prints raw HTML as text', '<div>x</div>', ['section: <div>x</div>']],
    [
      'labels a footnote',
      'x[^1]\n\n[^1]: note',
      ['section: x[^1]\n', 'section: [^1]: note'],
    ],
  ])('%s', (_name, gfm, expected) => {
    expect(outline(gfmToSlackBlocks(gfm))).toEqual(expected);
    expect(gfmToSlackBlocks(gfm.replaceAll('\n', '\r\n'))).toEqual(
      gfmToSlackBlocks(gfm)
    );
  });

  it('labels a footnote in a plain table cell', () => {
    expect(outline(gfmToSlackBlocks('| x[^1] |\n| - |\n\n[^1]: n'))).toEqual([
      'table: x[^1]',
      'section: [^1]: n',
    ]);
  });

  it.each([
    [
      'builder',
      () => markdownContentToSlackBlocks(md.table(['', 'b'], [['x', '']])),
    ],
    ['GFM', () => gfmToSlackBlocks('|  | b |\n|---|---|\n| x | |')],
  ])('shows a dash in an empty plain table cell from %s', (_source, render) => {
    expect(render()).toMatchObject([
      {
        type: 'table',
        rows: [
          [
            { type: 'raw_text', text: '—' },
            { type: 'raw_text', text: 'b' },
          ],
          [
            { type: 'raw_text', text: 'x' },
            { type: 'raw_text', text: '—' },
          ],
        ],
      },
    ]);
  });

  it('leads a task item with its box', () => {
    expect(
      outline(gfmToSlackBlocks('- [x] done\n- [ ] todo\n\n  more\n- plain'))
    ).toEqual(['list: ☑ done / ☐ todo\nmore / plain']);
  });

  it('gives no number to an item holding only a table', () => {
    const blocks = gfmToSlackBlocks('1. a\n2. | t |\n   | - |\n3. c');
    expect(outline(blocks)).toEqual(['list: a', 'table: t', 'list: c']);
    expect(blocks[2]).toMatchObject({
      elements: [{ type: 'rich_text_list', style: 'ordered', offset: 1 }],
    });
  });

  it('nests a list indented by a tab', () => {
    const [block] = gfmToSlackBlocks('- a\n\n\t- b');
    expect(block).toMatchObject({
      elements: [
        { type: 'rich_text_list' },
        { type: 'rich_text_list', indent: 1 },
      ],
    });
  });

  it('resolves link and image references to their first definition', () => {
    const payload = JSON.stringify(
      gfmToSlackBlocks(
        '[a][r] ![i][r]\n\n[r]: https://a.b/i.png\n[r]: https://c.d'
      )
    );
    expect(
      [...payload.matchAll(/"url":"([^"]*)"/g)].map(([, url]) => url)
    ).toEqual(['https://a.b/i.png', 'https://a.b/i.png']);
    expect(payload).not.toContain('https://c.d');
  });

  it('links only an absolute URL, after decoding its destination', () => {
    const payload = JSON.stringify(
      gfmToSlackBlocks(
        '[x](javascript:alert(1)) [y](&#106;avascript:x) [z](/p) [w](https://a.b/a\\|b)'
      )
    );
    expect(
      [...payload.matchAll(/"url":"([^"]*)"/g)].map(([, url]) => url)
    ).toEqual(['https://a.b/a|b']);
  });

  it('prints source past the parse budget as literal paragraphs', () => {
    const blocks = gfmToSlackBlocks(`${'**x** '.repeat(4_000)}\n\n_y_`);
    const sections = outline(blocks);
    expect(sections[0]).toMatch(/^section: \*\*x\*\* \*\*x\*\*/);
    expect(sections.join('').match(/\*\*x\*\*/g)).toHaveLength(4_000);
    expect(sections.at(-1)).toBe('section: _y_');
  });

  it('prints authored source past the parse budget as the string path did', () => {
    const source = `<tag> [label] \\ ${'x '.repeat(9_000)}\n\nend <b>`;
    const authored = md.authored(source);
    expect(serializeMarkdown(authored)).toMatch(/^&lt;tag> \\\[label\\\] \\\\/);
    expect(markdownContentToSlackBlocks(authored)).toEqual(
      gfmToSlackBlocks(source)
    );
    const sections = outline(markdownContentToSlackBlocks(authored));
    expect(sections[0]).toMatch(/^section: <tag> \[label\] \\ x/);
    expect(sections.join('').match(/x/g)).toHaveLength(9_000);
    expect(sections.at(-1)).toBe('section: end <b>');
  });

  it('never parses inert authored source, even once CRLF shrinks it under budget', () => {
    const source = `[label](https://example.test)\r\n\r\n${`${'x'.repeat(50)}\r\n`.repeat(320)}`;
    expect(source.replace(/\r\n/g, '\n').length).toBeLessThan(16_384);
    const authored = md.authored(source);
    expect(serializeMarkdown(authored)).toMatch(/^\\\[label\\\]\(/);
    const [first] = outline(markdownContentToSlackBlocks(authored));
    expect(first).toBe('section: [label](https://example.test)\n');
  });

  it('translates adversarial source in bounded time', () => {
    const inputs = [
      '*a '.repeat(2_000),
      '['.repeat(16_000),
      '`'.repeat(16_000),
      `${'> '.repeat(120)}x`,
      `${'- '.repeat(120)}x`,
      '| a |\n| - |\n'.repeat(1_000),
    ];
    const started = performance.now();
    for (const input of inputs) {
      gfmToSlackBlocks(input);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('drops whitespace-only source', () => {
    expect(gfmToSlackBlocks('\n\n  \n')).toEqual([]);
  });
});
