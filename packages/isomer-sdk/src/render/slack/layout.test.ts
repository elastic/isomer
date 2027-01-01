/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type {
  SlackBlock,
  SlackContainerBlock,
  SlackLayoutBlock,
  SlackLayoutChildBlock,
  SlackLayoutItem,
} from './blocks';
import { SLACK_LIMITS } from './blocks';
import { pie } from './data_visualization.fixtures';
import type { SlackEnvelopeDispatcher, SlackEnvelopeOptions } from './envelope';
import { slackWithFallback } from './fallback';
import { slackLayout } from './layout';
import { slackLimitProblems } from './limit_problems';
import { renderPostable } from './postable.fixtures';

const section = (text: string) => ({
  type: 'section' as const,
  text: { type: 'mrkdwn' as const, text },
});

const container = (
  title: string,
  child_blocks: SlackContainerBlock['child_blocks']
): SlackContainerBlock => ({
  type: 'container',
  title: { type: 'plain_text', text: title, emoji: true },
  child_blocks,
});

const layout = (
  rows: (SlackLayoutChildBlock | SlackLayoutItem)[][],
  fields: Partial<SlackLayoutBlock> = {}
): SlackLayoutBlock => ({
  type: 'layout',
  label: 'Board',
  rows: rows.map((items) => ({
    items: items.map((item) => ('block' in item ? item : { block: item })),
  })),
  ...fields,
});

const charted = (title: string) =>
  slackWithFallback(pie({ title }), [section(`${title} as text`)]);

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

const render = (
  blocks: ReadonlyArray<readonly SlackBlock[]>,
  options: SlackEnvelopeOptions = {}
) =>
  renderPostable(
    {
      type: 'composition',
      body: blocks.map((_, index) => ({ type: `n${index}` })),
    },
    dispatcherFor(blocks),
    { heading: false, ...options }
  );

const types = (row: { items: SlackLayoutItem[] }) =>
  row.items.map(({ block }) => block.type);

describe('slackLayout', () => {
  it('treats a title of only whitespace as none', () => {
    const [built] = slackLayout('Board', [
      [
        { title: ' ', blocks: [section('a')] },
        { title: '\t', blocks: [] },
      ],
    ]) as [SlackLayoutBlock];
    expect(built.rows[0]!.items).toEqual([{ block: section('a') }]);
  });

  it('makes each cell one item: its block, a container under its title, or its title alone', () => {
    const [built] = slackLayout('Board', [
      [
        { blocks: [section('a')] },
        { title: 'B', blocks: [section('b1'), section('b2')], width: 'wide' },
        { title: 'C', blocks: [] },
      ],
    ]) as [SlackLayoutBlock];
    const [a, b, c] = built.rows[0]!.items;
    expect(a).toEqual({ block: section('a') });
    expect(b).toEqual({
      block: container('B', [section('b1'), section('b2')]),
      width: 'wide',
    });
    expect(c?.block).toMatchObject({ type: 'header', text: { text: 'C' } });
  });

  it('gives a chart a row of its own, made wide beside its other blocks', () => {
    const chart = pie({ title: 'Share' });
    const [built] = slackLayout('Board', [
      [
        { blocks: [section('a')] },
        { title: 'Share', blocks: [section('says'), chart] },
        { blocks: [section('c')] },
      ],
    ]) as [SlackLayoutBlock];
    expect(built.rows.map(types)).toEqual([
      ['section'],
      ['container', 'data_visualization'],
      ['section'],
    ]);
    expect(built.rows[1]!.items[1]).toEqual({ block: chart, width: 'wide' });
  });

  it('puts a chart alone in its item where the title is its own, or beside a header where it is not', () => {
    const chart = pie({ title: 'Share' });
    const [same] = slackLayout('Board', [
      [{ title: 'Share', blocks: [chart] }],
    ]) as [SlackLayoutBlock];
    expect(same.rows.map(types)).toEqual([['data_visualization']]);
    const [other] = slackLayout('Board', [
      [{ title: 'Split', blocks: [chart] }],
    ]) as [SlackLayoutBlock];
    expect(other.rows.map(types)).toEqual([['header', 'data_visualization']]);
  });

  it('lists a row holding a cell of several untitled blocks between layouts, keeping block_id on the first', () => {
    const built = slackLayout(
      'Board',
      [
        [{ blocks: [section('a')] }],
        [
          { blocks: [section('b1'), section('b2')] },
          { title: 'C', blocks: [section('c')] },
        ],
        [{ blocks: [section('d')] }],
      ],
      { block_id: 'board', is_label_visible: true, fallbackLevel: 4 }
    );
    expect(built.map(({ type }) => type)).toEqual([
      'layout',
      'section',
      'section',
      'header',
      'section',
      'layout',
    ]);
    expect(built[3]).toMatchObject({ level: 4, text: { text: 'C' } });
    expect(built[0]).toMatchObject({
      block_id: 'board',
      is_label_visible: true,
    });
    expect(built[5]).not.toHaveProperty('block_id');
    expect(built[5]).not.toHaveProperty('is_label_visible');
  });

  it('skips a cell that renders nothing, keeping its row together', () => {
    const [built] = slackLayout('Board', [
      [{ blocks: [section('a')] }, { blocks: [] }, { blocks: [section('b')] }],
    ]) as [SlackLayoutBlock];
    expect(built.rows.map(types)).toEqual([['section', 'section']]);
  });

  it('continues a row past three cells in the next', () => {
    const [built] = slackLayout('Board', [
      ['a', 'b', 'c', 'd'].map((text) => ({ blocks: [section(text)] })),
    ]) as [SlackLayoutBlock];
    expect(built.rows.map(types)).toEqual([
      ['section', 'section', 'section'],
      ['section'],
    ]);
  });
});

describe('layout in the Slack envelope', () => {
  it('splits rows past layoutRowItems, and layouts past layoutRows, keeping block_id and the label on the first', () => {
    const rows = [
      Array.from({ length: SLACK_LIMITS.layoutRowItems + 1 }, (_, item) =>
        section(`0.${item}`)
      ),
      ...Array.from({ length: SLACK_LIMITS.layoutRows }, (_, row) => [
        section(`${row + 1}`),
      ]),
    ];
    const { blocks } = render([
      [layout(rows, { block_id: 'board', is_label_visible: true })],
    ]);
    const layouts = blocks as SlackLayoutBlock[];
    // A row of 4 items and 5 of 1 fit as 7 rows: layouts of 5 and 2.
    expect(layouts.map(({ rows: fitted }) => fitted.length)).toEqual([5, 2]);
    expect(layouts[0]!.rows.map((row) => row.items.length)).toEqual([
      3, 1, 1, 1, 1,
    ]);
    expect(layouts.map(({ block_id }) => block_id)).toEqual([
      'board',
      undefined,
    ]);
    expect(layouts.map(({ is_label_visible }) => is_label_visible)).toEqual([
      true,
      undefined,
    ]);
    expect(layouts.every(({ label }) => label === 'Board')).toBe(true);
  });

  it('starts a new row for a second chart or data_table, and gives a chart more than half its row', () => {
    const { blocks } = render([
      [
        layout([
          [section('a'), charted('A'), charted('B')],
          [section('x'), section('y'), charted('C')],
        ]),
      ],
    ]);
    // The third chart is past `dataVisualizationsPerMessage`, so it is its fallback.
    const [fitted] = blocks as [SlackLayoutBlock];
    expect(fitted.rows.map(types)).toEqual([
      ['section', 'data_visualization'],
      ['data_visualization'],
      ['section', 'section', 'section'],
    ]);
    // A chart beside a standard item has 2 of 4; wide makes it 3 of 5.
    expect(fitted.rows[0]!.items.map(({ width }) => width)).toEqual([
      undefined,
      'wide',
    ]);
  });

  it('makes a chart wide and its neighbours narrow where wide alone is not more than half', () => {
    const { blocks } = render([
      [layout([[section('a'), charted('A'), section('b')]])],
    ]);
    const [fitted] = blocks as [SlackLayoutBlock];
    expect(fitted.rows[0]!.items.map(({ width }) => width)).toEqual([
      'narrow',
      'wide',
      'narrow',
    ]);
  });

  it('lists a layout in reading order where an item cannot stay one block', () => {
    const many = container(
      'Many',
      Array.from(
        { length: SLACK_LIMITS.containerChildBlocks + 1 },
        (_, index) => section(`${index}`)
      )
    );
    const { blocks } = render([
      [layout([[section('a'), many]], { is_label_visible: true })],
    ]);
    expect(blocks.map(({ type }) => type)).toEqual([
      'section',
      'section',
      'header',
      ...many.child_blocks.map(() => 'section'),
    ]);
    expect(blocks[0]).toEqual(section('*Board*'));
  });

  it('lists a layout two levels inside a container or a layout', () => {
    const inner = layout([[section('i')]]);
    const deep = container('Outer', [
      layout([[container('Inner', [section('c')])]]),
    ]);
    const { blocks } = render([
      [layout([[container('Holds', [section('h'), inner])]])],
      [deep],
    ]);
    expect(slackLimitProblems({ text: 'T', blocks })).toEqual([]);
    const [outer, kept] = blocks as [SlackLayoutBlock, SlackContainerBlock];
    expect(outer.rows[0]!.items[0]!.block).toEqual(
      container('Holds', [section('h'), section('i')])
    );
    expect(kept.child_blocks.map(({ type }) => type)).toEqual([
      'header',
      'section',
    ]);
  });

  it('keeps a layout in a container where it holds no container', () => {
    const { blocks } = render([
      [container('Outer', [layout([[section('a'), section('b')]])])],
    ]);
    const [kept] = blocks as [SlackContainerBlock];
    expect(kept.child_blocks[0]).toMatchObject({ type: 'layout' });
  });

  it('fills fallback with stable blocks: a container as its title and children, a chart as its fallback, and no actions', () => {
    const { blocks } = render([
      [
        layout([
          [container('Box', [section('in')]), charted('Pie')],
          [
            {
              type: 'actions',
              elements: [
                {
                  type: 'button',
                  text: { type: 'plain_text', text: 'Go' },
                  action_id: 'go',
                },
              ],
            },
          ],
        ]),
      ],
    ]);
    const [fitted] = blocks as [SlackLayoutBlock];
    expect(fitted.fallback).toEqual([
      {
        type: 'header',
        text: { type: 'plain_text', text: 'Box', emoji: true },
      },
      section('in'),
      section('Pie as text'),
    ]);
  });

  it('keeps a fallback the renderer set, and fits it', () => {
    const long = 'x'.repeat(SLACK_LIMITS.sectionTextChars + 1);
    const { blocks } = render([
      [layout([[section('a')]], { fallback: [section(long)] })],
    ]);
    const [fitted] = blocks as [SlackLayoutBlock];
    expect(fitted.fallback).toHaveLength(1);
    expect(
      (fitted.fallback![0] as ReturnType<typeof section>).text.text.length
    ).toBeLessThanOrEqual(SLACK_LIMITS.sectionTextChars);
  });

  it('counts a layout as 1, every nested block and its fallback, and lists layouts from the last before truncating', () => {
    // Each layout: 1 + 3 containers of 1 + 2 children + 6 fallback blocks = 16.
    const board = (name: string) =>
      layout([
        ['a', 'b', 'c'].map((key) =>
          container(`${name}${key}`, [section('1'), section('2')])
        ),
      ]);
    const { blocks } = render([
      [board('A')],
      [board('B')],
      [board('C')],
      [board('D')],
    ]);
    // 4 × 16 = 64; listing D leaves 3 × 16 + 3 containers = 51; listing C, 34 + 6 = 40.
    expect(blocks.map(({ type }) => type)).toEqual([
      'layout',
      'layout',
      ...Array.from({ length: 6 }, () => 'container'),
    ]);
  });

  const tooLong = 'x'.repeat(SLACK_LIMITS.sectionTextChars + 1);

  it('fits the fallback of a chart, and keeps actions, in a layout inside a container listed for the block budget', () => {
    const chart = slackWithFallback(pie(), [section(tooLong)]);
    const actions: SlackBlock = {
      type: 'actions',
      elements: [
        {
          type: 'button',
          text: { type: 'plain_text', text: 'Go' },
          action_id: 'go',
        },
      ],
    };
    const { blocks } = render([
      [container('Box', [layout([[section('a'), chart], [actions]])])],
      ...Array.from({ length: 45 }, () => [{ type: 'divider' as const }]),
    ]);
    const [box] = blocks as [SlackContainerBlock];
    expect(box.child_blocks.map(({ type }) => type)).toEqual([
      'section',
      'section',
      'actions',
    ]);
  });

  it('fits the fallback of a chart a layout inside a container leaves when capping lists it', () => {
    const chart = (text: string) => slackWithFallback(pie(), [section(text)]);
    const { blocks } = render([
      [
        container('Box', [
          layout([
            [chart(tooLong)],
            [chart(tooLong)],
            [slackWithFallback(pie(), [section('c1'), section('c2')])],
          ]),
        ]),
      ],
    ]);
    expect(JSON.stringify(blocks)).not.toContain('data_visualization');
  });

  it('keeps layouts with nativeBlocks: false, with the fallback of each chart in them', () => {
    const result = render([[layout([[section('a'), charted('A')]])]]);
    const fitted = result.blocks[0] as SlackLayoutBlock;
    expect(types(fitted.rows[0]!)).toEqual(['section', 'data_visualization']);
    const without = result.withoutNativeBlocks!.blocks[0] as SlackLayoutBlock;
    expect(types(without.rows[0]!)).toEqual(['section', 'section']);
    expect(
      slackLimitProblems({
        text: 'T',
        blocks: result.withoutNativeBlocks!.blocks,
      })
    ).toEqual([]);
  });

  it('asks for the upload of a picture only a layout fallback shows', () => {
    const result = renderPostable(
      { type: 'composition', body: [{ type: 'chart' }] },
      {
        ...dispatcherFor([]),
        renderSlack: (_node, collector) => {
          const ref = collector!.allocate({ type: 'chart' }, 'Share');
          const picture = {
            type: 'image' as const,
            alt_text: 'Share',
            slack_file: { ref },
          };
          return [
            layout([[section('a'), slackWithFallback(pie(), [picture])]]),
          ];
        },
      },
      { heading: false, collectAssets: true }
    );
    const [fitted] = result.blocks as [SlackLayoutBlock];
    expect(types(fitted.rows[0]!)).toEqual(['section', 'data_visualization']);
    expect(fitted.fallback?.map(({ type }) => type)).toEqual([
      'section',
      'image',
    ]);
    expect(result.assets.map(({ ref }) => ref)).toEqual(['asset-0']);
  });
});
