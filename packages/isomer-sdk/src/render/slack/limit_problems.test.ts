/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type {
  SlackActionElement,
  SlackBlock,
  SlackContainerBlock,
  SlackContainerChildBlock,
  SlackDataTableBlock,
  SlackDataTableCell,
  SlackLayoutBlock,
  SlackLayoutChildBlock,
  SlackLayoutFallbackBlock,
  SlackLayoutItem,
  SlackOptionObject,
} from './blocks';
import { SLACK_LIMITS } from './blocks';
import { line, pie } from './data_visualization.fixtures';
import { slackLimitProblems, unmodeledSlackBlockTypes } from './limit_problems';
import { unmodeledSlackBlock } from './unmodeled';

const plain = (text: string) => ({ type: 'plain_text' as const, text });
const raw = (text: string) => ({ type: 'raw_text' as const, text });
const dataTable = (rows: SlackDataTableCell[][]): SlackDataTableBlock => ({
  type: 'data_table',
  caption: 'Table',
  rows,
});
const mrkdwn = (text: string) => ({ type: 'mrkdwn' as const, text });

describe('slackLimitProblems', () => {
  it('names a header or container title of only whitespace', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          { type: 'header', text: plain(' ') },
          {
            type: 'container',
            title: plain('\n'),
            child_blocks: [{ type: 'divider' }],
          },
        ],
      })
    ).toEqual([
      'blocks[0] (header) text is empty; Slack requires at least 1.',
      'blocks[1] (container) title is empty; Slack requires at least 1.',
    ]);
  });

  it('names a header or container title that is missing or not text, rather than throwing', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          { type: 'header' } as unknown as SlackBlock,
          {
            type: 'header',
            text: { type: 'plain_text', text: 3 },
          } as unknown as SlackBlock,
          {
            type: 'container',
            child_blocks: [{ type: 'divider' }],
          } as unknown as SlackBlock,
        ],
      })
    ).toEqual([
      'blocks[0] (header) text is empty; Slack requires at least 1.',
      'blocks[1] (header) text is empty; Slack requires at least 1.',
      'blocks[2] (container) title is empty; Slack requires at least 1.',
    ]);
  });

  it('accepts a message within every limit', () => {
    const blocks: SlackBlock[] = [
      { type: 'header', text: plain('Summary') },
      { type: 'section', text: mrkdwn('All good.'), fields: [mrkdwn('a')] },
      { type: 'context', elements: [mrkdwn('note')] },
    ];
    expect(slackLimitProblems({ text: 'Summary', blocks })).toEqual([]);
  });

  it('names each block and limit it breaks', () => {
    const blocks: SlackBlock[] = [
      {
        type: 'header',
        text: plain('h'.repeat(SLACK_LIMITS.headerTextChars + 1)),
      },
      {
        type: 'section',
        text: mrkdwn('s'.repeat(SLACK_LIMITS.sectionTextChars + 1)),
        fields: Array.from({ length: SLACK_LIMITS.fieldsPerSection + 1 }, () =>
          mrkdwn('f')
        ),
      },
      {
        type: 'context',
        elements: Array.from({ length: SLACK_LIMITS.contextElements + 1 }, () =>
          mrkdwn('c')
        ),
      },
    ];
    expect(slackLimitProblems({ text: 'Summary', blocks })).toEqual([
      'blocks[0] (header) text has 151 characters; Slack allows 150.',
      'blocks[1] (section) text has 3001 characters; Slack allows 3000.',
      'blocks[1] (section) fields has 11; Slack allows 10.',
      'blocks[2] (context) elements has 11; Slack allows 10.',
    ]);
  });

  it('counts blocks and fallback text across the message', () => {
    const blocks: SlackBlock[] = Array.from(
      { length: SLACK_LIMITS.blocksPerMessage + 1 },
      () => ({ type: 'divider' })
    );
    expect(
      slackLimitProblems({
        text: 't'.repeat(SLACK_LIMITS.fallbackTextChars + 1),
        blocks,
      })
    ).toEqual([
      'The message blocks has 51; Slack allows 50.',
      'The fallback text has 4001 characters; Slack allows 4000.',
    ]);
  });

  it('counts table cell text across every table in the message', () => {
    const half = Math.ceil(SLACK_LIMITS.tableCellCharsPerMessage / 2);
    const table = (text: string): SlackBlock => ({
      type: 'table',
      rows: [
        [
          { type: 'raw_text', text },
          {
            type: 'rich_text',
            elements: [
              {
                type: 'rich_text_section',
                elements: [{ type: 'link', url: 'https://x.co' }],
              },
            ],
          },
        ],
      ],
    });
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [table('a'.repeat(half)), table('b'.repeat(half))],
      })
    ).toEqual([
      `The message's table cells have ${2 * (half + 'https://x.co'.length)} characters; Slack allows ${SLACK_LIMITS.tableCellCharsPerMessage}.`,
    ]);
  });

  const over = (limit: number) => 'x'.repeat(limit + 1);
  const option = (
    fields: Partial<SlackOptionObject> = {}
  ): SlackOptionObject => ({
    text: plain('o'),
    value: 'v',
    ...fields,
  });
  const options = (count: number) =>
    Array.from({ length: count }, () => option());
  const actions = (element: SlackActionElement): SlackBlock => ({
    type: 'actions',
    elements: [element],
  });
  const button = (
    fields: Partial<Extract<SlackActionElement, { type: 'button' }>> = {}
  ) => actions({ type: 'button', text: plain('Go'), ...fields });
  const select = (
    fields: Partial<Extract<SlackActionElement, { type: 'static_select' }>>
  ) => actions({ type: 'static_select', action_id: 'a', ...fields });

  const container = (
    fields: Partial<Extract<SlackBlock, { type: 'container' }>> = {}
  ): SlackBlock => ({
    type: 'container',
    title: plain('Impact'),
    child_blocks: [{ type: 'divider' }],
    ...fields,
  });

  // One message per limit, each breaking only that limit.
  const breaking = {
    blocksPerMessage: Array.from(
      { length: SLACK_LIMITS.blocksPerMessage + 1 },
      (): SlackBlock => ({ type: 'divider' })
    ),
    containerTitleChars: [
      container({ title: plain(over(SLACK_LIMITS.containerTitleChars)) }),
    ],
    containerSubtitleChars: [
      container({
        subtitle: mrkdwn(over(SLACK_LIMITS.containerSubtitleChars)),
      }),
    ],
    containerChildBlocks: [
      container({
        child_blocks: Array.from(
          { length: SLACK_LIMITS.containerChildBlocks + 1 },
          () => ({ type: 'divider' as const })
        ),
      }),
    ],
    layoutLabelChars: [
      {
        type: 'layout',
        label: over(SLACK_LIMITS.layoutLabelChars),
        rows: [{ items: [{ block: { type: 'divider' } }] }],
      },
    ],
    layoutRows: [
      {
        type: 'layout',
        label: 'L',
        rows: Array.from({ length: SLACK_LIMITS.layoutRows + 1 }, () => ({
          items: [{ block: { type: 'divider' as const } }],
        })),
      },
    ],
    layoutRowItems: [
      {
        type: 'layout',
        label: 'L',
        rows: [
          {
            items: Array.from(
              { length: SLACK_LIMITS.layoutRowItems + 1 },
              () => ({ block: { type: 'divider' as const } })
            ),
          },
        ],
      },
    ],
    sectionTextChars: [
      { type: 'section', text: mrkdwn(over(SLACK_LIMITS.sectionTextChars)) },
    ],
    sectionFieldChars: [
      {
        type: 'section',
        fields: [mrkdwn(over(SLACK_LIMITS.sectionFieldChars))],
      },
    ],
    contextElementChars: [
      {
        type: 'context',
        elements: [mrkdwn(over(SLACK_LIMITS.contextElementChars))],
      },
    ],
    headerTextChars: [
      { type: 'header', text: plain(over(SLACK_LIMITS.headerTextChars)) },
    ],
    fieldsPerSection: [
      {
        type: 'section',
        fields: Array.from({ length: SLACK_LIMITS.fieldsPerSection + 1 }, () =>
          mrkdwn('f')
        ),
      },
    ],
    contextElements: [
      {
        type: 'context',
        elements: Array.from({ length: SLACK_LIMITS.contextElements + 1 }, () =>
          mrkdwn('c')
        ),
      },
    ],
    buttonsPerActions: [
      {
        type: 'actions',
        elements: Array.from(
          { length: SLACK_LIMITS.buttonsPerActions + 1 },
          (): SlackActionElement => ({ type: 'button', text: plain('Go') })
        ),
      },
    ],
    fallbackTextChars: [],
    optionTextChars: [
      select({
        options: [option({ text: plain(over(SLACK_LIMITS.optionTextChars)) })],
      }),
    ],
    optionsPerSelect: [
      select({ options: options(SLACK_LIMITS.optionsPerSelect + 1) }),
    ],
    optionsPerOverflow: [
      actions({
        type: 'overflow',
        action_id: 'a',
        options: options(SLACK_LIMITS.optionsPerOverflow + 1),
      }),
    ],
    optionsPerChoice: [
      {
        type: 'section',
        text: mrkdwn('Pick'),
        accessory: {
          type: 'radio_buttons',
          action_id: 'a',
          options: options(SLACK_LIMITS.optionsPerChoice + 1),
        },
      },
    ],
    optionGroupsPerSelect: [
      select({
        option_groups: Array.from(
          { length: SLACK_LIMITS.optionGroupsPerSelect + 1 },
          () => ({ label: plain('g'), options: [option()] })
        ),
      }),
    ],
    optionValueChars: [
      actions({
        type: 'checkboxes',
        action_id: 'a',
        options: [option({ value: over(SLACK_LIMITS.optionValueChars) })],
      }),
    ],
    buttonValueChars: [button({ value: over(SLACK_LIMITS.buttonValueChars) })],
    urlChars: [button({ url: over(SLACK_LIMITS.urlChars) })],
    actionIdChars: [button({ action_id: over(SLACK_LIMITS.actionIdChars) })],
    richTextListMaxIndent: [
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_list',
            style: 'bullet',
            indent: SLACK_LIMITS.richTextListMaxIndent + 1,
            elements: [],
          },
        ],
      },
    ],
    dataVisualizationsPerMessage: Array.from(
      { length: SLACK_LIMITS.dataVisualizationsPerMessage + 1 },
      () => pie()
    ),
    dataVisualizationTitleChars: [
      pie({ title: over(SLACK_LIMITS.dataVisualizationTitleChars) }),
    ],
    dataVisualizationLabelChars: [
      pie({
        chart: {
          type: 'pie',
          segments: [
            { label: over(SLACK_LIMITS.dataVisualizationLabelChars), value: 1 },
          ],
        },
      }),
    ],
    dataVisualizationAxisLabelChars: [
      line(['a'], [{ name: 's', values: [1] }], {
        x_label: over(SLACK_LIMITS.dataVisualizationAxisLabelChars),
      }),
    ],
    dataVisualizationSeries: [
      pie({
        chart: {
          type: 'pie',
          segments: Array.from(
            { length: SLACK_LIMITS.dataVisualizationSeries + 1 },
            (_, index) => ({ label: `s${index}`, value: 1 })
          ),
        },
      }),
    ],
    dataVisualizationPoints: [
      line(
        Array.from(
          { length: SLACK_LIMITS.dataVisualizationPoints + 1 },
          (_, index) => `c${index}`
        ),
        [
          {
            name: 's',
            values: Array.from(
              { length: SLACK_LIMITS.dataVisualizationPoints + 1 },
              () => 1
            ),
          },
        ]
      ),
    ],
    tableCellCharsPerMessage: [
      {
        type: 'table',
        rows: [
          [
            {
              type: 'raw_text',
              text: over(SLACK_LIMITS.tableCellCharsPerMessage),
            },
          ],
        ],
      },
    ],
    tableRows: [
      {
        type: 'table',
        rows: Array.from({ length: SLACK_LIMITS.tableRows + 1 }, () => [
          { type: 'raw_text' as const, text: 'c' },
        ]),
      },
    ],
    tableColumns: [
      {
        type: 'table',
        rows: [
          Array.from({ length: SLACK_LIMITS.tableColumns + 1 }, () => ({
            type: 'raw_text' as const,
            text: 'c',
          })),
        ],
      },
    ],
    dataTableCellCharsPerMessage: [
      dataTable([
        [raw('H')],
        [raw(over(SLACK_LIMITS.dataTableCellCharsPerMessage))],
      ]),
    ],
    dataTableRows: [
      dataTable(
        Array.from({ length: SLACK_LIMITS.dataTableRows + 1 }, () => [raw('c')])
      ),
    ],
    dataTableColumns: [
      dataTable(
        Array.from({ length: 2 }, () =>
          Array.from({ length: SLACK_LIMITS.dataTableColumns + 1 }, () =>
            raw('c')
          )
        )
      ),
    ],
    dataTablePageSize: [
      {
        ...dataTable([[raw('H')], [raw('c')]]),
        page_size: SLACK_LIMITS.dataTablePageSize + 1,
      },
    ],
    imageUrlChars: [
      {
        type: 'context',
        elements: [
          {
            type: 'image',
            image_url: over(SLACK_LIMITS.imageUrlChars),
            alt_text: 'a',
          },
        ],
      },
    ],
    imageAltTextChars: [
      {
        type: 'section',
        text: mrkdwn('s'),
        accessory: {
          type: 'image',
          image_url: 'https://x.co/i.png',
          alt_text: over(SLACK_LIMITS.imageAltTextChars),
        },
      },
    ],
    imageTitleChars: [
      {
        type: 'image',
        image_url: 'https://x.co/i.png',
        alt_text: 'a',
        title: plain(over(SLACK_LIMITS.imageTitleChars)),
      },
    ],
    videoTitleChars: [
      {
        type: 'video',
        title: plain(over(SLACK_LIMITS.videoTitleChars)),
        video_url: 'https://x.co/v',
        thumbnail_url: 'https://x.co/t.png',
        alt_text: 'a',
      },
    ],
    videoDescriptionChars: [
      {
        type: 'video',
        title: plain('t'),
        description: plain(over(SLACK_LIMITS.videoDescriptionChars)),
        video_url: 'https://x.co/v',
        thumbnail_url: 'https://x.co/t.png',
        alt_text: 'a',
      },
    ],
    videoAuthorNameChars: [
      {
        type: 'video',
        title: plain('t'),
        author_name: over(SLACK_LIMITS.videoAuthorNameChars),
        video_url: 'https://x.co/v',
        thumbnail_url: 'https://x.co/t.png',
        alt_text: 'a',
      },
    ],
    buttonTextChars: [
      button({ text: plain(over(SLACK_LIMITS.buttonTextChars)) }),
    ],
    placeholderChars: [
      select({ placeholder: plain(over(SLACK_LIMITS.placeholderChars)) }),
    ],
    optionGroupLabelChars: [
      select({
        option_groups: [
          {
            label: plain(over(SLACK_LIMITS.optionGroupLabelChars)),
            options: [option()],
          },
        ],
      }),
    ],
  } satisfies Record<keyof typeof SLACK_LIMITS, SlackBlock[]>;

  it.each(Object.entries(breaking).filter(([, blocks]) => blocks.length > 0))(
    'reports a message past %s',
    (limit, blocks) => {
      const max = SLACK_LIMITS[limit as keyof typeof SLACK_LIMITS];
      const problems = slackLimitProblems({ text: 'T', blocks });

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`Slack allows ${max}.`);
    }
  );

  it.each([
    [
      'an empty row',
      [[]],
      'blocks[0] (table) rows[0] cells is empty; Slack requires at least 1.',
    ],
    [
      'an empty raw_text cell',
      [[{ type: 'raw_text' as const, text: '' }]],
      'blocks[0] (table) rows[0][0] text is empty; Slack requires at least 1.',
    ],
  ])('reports a table with %s', (_label, rows, problem) => {
    expect(
      slackLimitProblems({ text: 'T', blocks: [{ type: 'table', rows }] })
    ).toEqual([problem]);
  });

  it.each<[string, Partial<SlackDataTableBlock>, string[]]>([
    ['a header and a row', {}, []],
    [
      'no rows past the header',
      { rows: [[raw('H')]] },
      [
        'blocks[0] (data_table) rows has 1; Slack requires at least 2, the first the header.',
      ],
    ],
    [
      'an empty caption',
      { caption: '' },
      ['blocks[0] (data_table) caption is empty; Slack requires at least 1.'],
    ],
    [
      'a rich_text header cell',
      {
        rows: [
          [{ type: 'rich_text', elements: [] }],
          [{ type: 'raw_number', value: 1 }],
        ],
      },
      [
        'blocks[0] (data_table) rows[0][0] is rich_text; Slack does not accept it in the header.',
      ],
    ],
    [
      'a row shorter than the header',
      { rows: [[raw('A'), raw('B')], [raw('a')]] },
      [
        'blocks[0] (data_table) rows[1] has 1 cells and the header 2; Slack requires every row the same length.',
      ],
    ],
    [
      'an empty cell, a number that is not finite, and a page size of 0',
      {
        rows: [
          [raw('A'), raw('B')],
          [raw(''), { type: 'raw_number', value: NaN }],
        ],
        page_size: 0,
      },
      [
        'blocks[0] (data_table) rows[1][0] text is empty; Slack requires at least 1.',
        'blocks[0] (data_table) rows[1][1] value is not a finite number.',
        'blocks[0] (data_table) page_size is 0; Slack requires at least 1.',
      ],
    ],
    [
      'a fractional page size',
      { page_size: 1.5 },
      [
        'blocks[0] (data_table) page_size is 1.5; Slack requires a whole number.',
      ],
    ],
    [
      'a row header past the last column',
      { row_header_column_index: 1 },
      [
        'blocks[0] (data_table) row_header_column_index is 1; Slack requires a whole number from 0 to 0.',
      ],
    ],
  ])('checks a data_table with %s', (_label, fields, problems) => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [{ ...dataTable([[raw('H')], [raw('c')]]), ...fields }],
      })
    ).toEqual(problems);
  });

  it('reports a wrapped block of its type without reading its rows', () => {
    const type: string = 'data_table';
    expect(
      slackLimitProblems({ text: 'T', blocks: [unmodeledSlackBlock({ type })] })
    ).toEqual([
      'blocks[0] (data_table) is wrapped in `unmodeledSlackBlock`, but Isomer models `data_table` blocks: return it unwrapped so its limits are fitted.',
    ]);
  });

  it('counts data_table cells apart from table cells, and rejects a data_table in a container', () => {
    const table: SlackBlock = {
      type: 'table',
      rows: [[raw('t'.repeat(SLACK_LIMITS.tableCellCharsPerMessage))]],
    };
    const data = dataTable([
      [raw('H')],
      [raw('d'.repeat(SLACK_LIMITS.dataTableCellCharsPerMessage - 1))],
    ]);
    expect(slackLimitProblems({ text: 'T', blocks: [table, data] })).toEqual(
      []
    );
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          {
            type: 'container',
            title: plain('C'),
            child_blocks: [data as unknown as SlackContainerChildBlock],
          },
        ],
      })
    ).toEqual([
      'blocks[0] (container) child_blocks[0] is a data_table; Slack does not accept one inside a container.',
    ]);
  });

  it('checks list indent in a table cell, but caps text only at the top level', () => {
    const longSection = {
      type: 'rich_text_section' as const,
      elements: [
        { type: 'text' as const, text: over(SLACK_LIMITS.sectionTextChars) },
      ],
    };
    const list = (indent: number) => ({
      type: 'rich_text_list' as const,
      style: 'bullet' as const,
      indent,
      elements: [longSection],
    });
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          {
            type: 'table',
            rows: [
              [
                {
                  type: 'rich_text',
                  elements: [
                    list(SLACK_LIMITS.richTextListMaxIndent + 1),
                    longSection,
                  ],
                },
              ],
            ],
          },
          { type: 'rich_text', elements: [list(0)] },
        ],
      })
    ).toEqual([
      `blocks[0] (table) rows[0][0] elements[0] indent has ${SLACK_LIMITS.richTextListMaxIndent + 1}; Slack allows ${SLACK_LIMITS.richTextListMaxIndent}.`,
    ]);
  });

  it('names the nested element that breaks a limit', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [button({ text: plain(over(SLACK_LIMITS.buttonTextChars)) })],
      })
    ).toEqual([
      `blocks[0] (actions) elements[0] text has ${SLACK_LIMITS.buttonTextChars + 1} characters; Slack allows ${SLACK_LIMITS.buttonTextChars}.`,
    ]);
  });

  it('names a wrapped block of a type Isomer models, and leaves an unmodeled one alone', () => {
    const type: string = 'divider';
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          unmodeledSlackBlock({ type: 'carousel', elements: [] }),
          unmodeledSlackBlock({ type }),
        ],
      })
    ).toEqual([
      'blocks[1] (divider) is wrapped in `unmodeledSlackBlock`, but Isomer models `divider` blocks: return it unwrapped so its limits are fitted.',
    ]);
  });

  it('names a wrapped table whose cell has no text rather than throwing', () => {
    const type: string = 'table';
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [unmodeledSlackBlock({ type, rows: [[{ type: 'number' }]] })],
      })
    ).toEqual([
      'blocks[0] (table) is wrapped in `unmodeledSlackBlock`, but Isomer models `table` blocks: return it unwrapped so its limits are fitted.',
    ]);
  });
});

describe('slackLimitProblems inside a container', () => {
  const container = (child_blocks: SlackBlock[]): SlackBlock =>
    ({
      type: 'container',
      title: plain('Impact'),
      child_blocks,
    }) as SlackBlock;

  it('checks each child, naming it under the container', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          container([
            { type: 'divider' },
            {
              type: 'section',
              text: mrkdwn('s'.repeat(SLACK_LIMITS.sectionTextChars + 1)),
            },
          ]),
        ],
      })
    ).toEqual([
      `blocks[0] (container) child_blocks[1] (section) text has ${SLACK_LIMITS.sectionTextChars + 1} characters; Slack allows ${SLACK_LIMITS.sectionTextChars}.`,
    ]);
  });

  it('counts a container as one block, and its tables toward the message', () => {
    const cells = SLACK_LIMITS.tableCellCharsPerMessage / 2 + 1;
    const table: SlackBlock = {
      type: 'table',
      rows: [[{ type: 'raw_text', text: 'x'.repeat(cells) }]],
    };
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          table,
          container([table]),
          ...Array.from(
            { length: SLACK_LIMITS.blocksPerMessage - 2 },
            (): SlackBlock => ({ type: 'divider' })
          ),
        ],
      })
    ).toEqual([
      `The message's table cells have ${cells * 2} characters; Slack allows ${SLACK_LIMITS.tableCellCharsPerMessage}.`,
    ]);
  });

  it('reports an empty container and one nested in another', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [container([]), container([container([{ type: 'divider' }])])],
      })
    ).toEqual([
      'blocks[0] (container) child_blocks is empty; Slack requires at least 1.',
      'blocks[1] (container) child_blocks[0] is a container; Slack does not accept one inside another.',
    ]);
  });

  it('notes and checks a wrapped child', () => {
    const type: string = 'divider';
    const blocks = [
      container([
        unmodeledSlackBlock({ type: 'carousel', elements: [] }),
        unmodeledSlackBlock({ type }),
      ]),
    ];
    expect(slackLimitProblems({ text: 'T', blocks })).toEqual([
      'blocks[0] (container) child_blocks[1] (divider) is wrapped in `unmodeledSlackBlock`, but Isomer models `divider` blocks: return it unwrapped so its limits are fitted.',
    ]);
    expect(unmodeledSlackBlockTypes(blocks)).toEqual(['carousel']);
  });
});

describe('slackLimitProblems inside a layout', () => {
  const divider = { type: 'divider' as const };
  const layout = (
    rows: SlackLayoutItem[][],
    fields: Partial<SlackLayoutBlock> = {}
  ): SlackLayoutBlock => ({
    type: 'layout',
    label: 'Board',
    rows: rows.map((items) => ({ items })),
    ...fields,
  });
  const container = (
    child_blocks: SlackContainerChildBlock[]
  ): SlackContainerBlock => ({
    type: 'container',
    title: plain('Box'),
    child_blocks,
  });

  it('names a nested block under its row and item', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          layout([
            [
              { block: divider },
              {
                block: {
                  type: 'section',
                  text: mrkdwn('s'.repeat(SLACK_LIMITS.sectionTextChars + 1)),
                },
              },
            ],
          ]),
        ],
      })
    ).toEqual([
      `blocks[0] (layout) rows[0] items[1] (section) text has ${SLACK_LIMITS.sectionTextChars + 1} characters; Slack allows ${SLACK_LIMITS.sectionTextChars}.`,
    ]);
  });

  it('reports empty rows, two wide blocks in a row, and a chart with half its row or less', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          layout([]),
          layout([
            [],
            [{ block: pie() }, { block: dataTable([[raw('a')], [raw('1')]]) }],
            [{ block: pie() }, { block: divider, width: 'wide' }],
          ]),
        ],
      })
    ).toEqual([
      'blocks[0] (layout) rows is empty; Slack requires at least 1.',
      'blocks[1] (layout) rows[0] items is empty; Slack requires at least 1.',
      'blocks[1] (layout) rows[1] holds more than one carousel, data_table or data_visualization; Slack accepts one per row.',
      'blocks[1] (layout) rows[1] gives its data_visualization half its width or less; Slack requires more than half.',
      'blocks[1] (layout) rows[2] gives its data_visualization half its width or less; Slack requires more than half.',
    ]);
  });

  it('reports a layout in a layout, and a container and layout nested three levels deep', () => {
    const inner = layout([[{ block: divider }]]);
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          layout([
            [{ block: inner as unknown as SlackLayoutChildBlock }],
            [{ block: container([inner]) }],
          ]),
          container([
            layout([
              [{ block: container([divider as SlackContainerChildBlock]) }],
            ]),
          ]),
        ],
      })
    ).toEqual([
      'blocks[0] (layout) rows[0] items[0] is a layout; Slack does not accept one inside another.',
      'blocks[0] (layout) rows[1] items[0] nests too deep. Slack accepts a container and a layout nested in each other two levels deep at most.',
      'blocks[1] (container) child_blocks[0] nests too deep. Slack accepts a container and a layout nested in each other two levels deep at most.',
    ]);
  });

  it('reports an item with no block rather than throwing', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [layout([[{} as SlackLayoutItem]])],
      })
    ).toEqual([
      'blocks[0] (layout) rows[0] items[0] has no block; Slack requires one.',
    ]);
  });

  it('reports a fallback block Slack does not accept there', () => {
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [
          layout([[{ block: divider }]], {
            fallback: [
              divider,
              container([divider]) as unknown as SlackLayoutFallbackBlock,
            ],
          }),
        ],
      })
    ).toEqual([
      'blocks[0] (layout) fallback[1] is a container; Slack accepts only context, divider, header, image, rich_text, section, table and video there.',
    ]);
  });

  it('counts a layout as 1, every nested block and its fallback', () => {
    // 1 + a container of 1 + 2 children + 1 more item + 2 fallback blocks = 7.
    const board = layout(
      [[{ block: container([divider, divider]) }, { block: divider }]],
      { fallback: [divider, divider] }
    );
    const fill = (count: number): SlackBlock[] =>
      Array.from({ length: count }, () => divider);
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [board, ...fill(SLACK_LIMITS.blocksPerMessage - 7)],
      })
    ).toEqual([]);
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: [board, ...fill(SLACK_LIMITS.blocksPerMessage - 6)],
      })
    ).toEqual([
      `The message blocks has ${SLACK_LIMITS.blocksPerMessage + 1}; Slack allows ${SLACK_LIMITS.blocksPerMessage}.`,
    ]);
  });
});

describe('unmodeledSlackBlockTypes', () => {
  it('names each type Isomer does not model once, wrapped or not', () => {
    const blocks = [
      unmodeledSlackBlock({ type: 'carousel', elements: [] }),
      { type: 'carousel' } as unknown as SlackBlock,
      { type: 'divider' } satisfies SlackBlock,
    ];
    expect(unmodeledSlackBlockTypes(blocks)).toEqual(['carousel']);
  });
});
