/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { SlackAssetCollector } from './assets';
import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackContainerBlock,
  type SlackLayoutBlock,
  type SlackLayoutChildBlock,
  type SlackSectionBlock,
  type SlackTableBlock,
} from './blocks';
import type { SlackEnvelopeDispatcher } from './envelope';
import { slackLayout } from './layout';
import { renderPostable } from './postable.fixtures';
import { unmodeledSlackBlock } from './unmodeled';

const mrkdwn = (text: string) => ({ type: 'mrkdwn' as const, text });
const plain = (text: string) => ({ type: 'plain_text' as const, text });
const section = (text: string): SlackSectionBlock => ({
  type: 'section',
  text: mrkdwn(text),
});
const header = (text: string) => ({
  type: 'header' as const,
  text: { ...plain(text), emoji: true },
});
const container = (
  title: string,
  child_blocks: SlackContainerBlock['child_blocks']
): SlackContainerBlock => ({
  type: 'container',
  title: plain(title),
  child_blocks,
});
// Takes any block, so a test can nest what Slack refuses.
const layout = (
  rows: readonly (readonly SlackBlock[])[],
  fields: Partial<SlackLayoutBlock> = {}
): SlackLayoutBlock => ({
  type: 'layout',
  label: 'Panels',
  rows: rows.map((blocks) => ({
    items: blocks.map((block) => ({ block: block as SlackLayoutChildBlock })),
  })),
  ...fields,
});
const spacer = section(' ');
const table = (cellChars: number): SlackTableBlock => ({
  type: 'table',
  rows: [
    [{ type: 'raw_text', text: 'H' }],
    [{ type: 'raw_text', text: 'x'.repeat(cellChars) }],
  ],
});

const render = (blocks: readonly SlackBlock[]) =>
  renderPostable({ type: 'view', body: [{ type: 'n' }] }, {
    renderText: ({ type }) => type,
    renderMarkdown: ({ type }) => type,
    renderSlack: () => blocks,
  } satisfies SlackEnvelopeDispatcher<{ type: string }>).blocks;

describe('the Slack envelope and layouts', () => {
  it('keeps a layout that fits, with its fields and item widths', () => {
    const fitted = layout([[section('a'), container('B', [section('b')])]], {
      block_id: 'grid',
      is_label_visible: true,
      grid_lines: 'rows',
    });
    fitted.rows[0]!.items[0]!.width = 'narrow';
    expect(render([fitted])).toEqual([fitted]);
  });

  it('splits rows past three items and layouts past five rows, keeping the block id on the first', () => {
    const items = Array.from({ length: 16 }, (_, index) =>
      section(`s${index}`)
    );
    const blocks = render([
      layout([items], {
        block_id: 'grid',
        is_label_visible: true,
        grid_lines: 'outer',
      }),
    ]);
    const rows = (from: number, to: number) =>
      Array.from({ length: Math.ceil((to - from) / 3) }, (_, row) => ({
        items: items
          .slice(from + row * 3, Math.min(from + row * 3 + 3, to))
          .map((block) => ({ block })),
      }));
    expect(blocks).toEqual([
      {
        type: 'layout',
        label: 'Panels',
        block_id: 'grid',
        is_label_visible: true,
        grid_lines: 'outer',
        rows: rows(0, 15),
      },
      {
        type: 'layout',
        label: 'Panels',
        grid_lines: 'outer',
        rows: rows(15, 16),
      },
    ]);
  });

  it('clamps the label', () => {
    const [block] = render([
      layout([[section('a')]], {
        label: 'l'.repeat(SLACK_LIMITS.layoutLabelChars + 1),
      }),
    ]);
    expect(block?.type === 'layout' && block.label).toHaveLength(
      SLACK_LIMITS.layoutLabelChars
    );
  });

  it('unwraps in place a row holding a block Slack refuses in a layout', () => {
    const markdown = unmodeledSlackBlock({ type: 'markdown', text: '**b**' });
    expect(
      render([
        layout([[section('a')], [section('b'), markdown], [section('c')]], {
          block_id: 'grid',
        }),
      ])
    ).toEqual([
      layout([[section('a')]], { block_id: 'grid' }),
      section('b'),
      spacer,
      markdown,
      layout([[section('c')]]),
    ]);
  });

  it('keeps blocks Slack accepts in a layout that Isomer does not model', () => {
    const carousel = unmodeledSlackBlock({ type: 'carousel' });
    expect(render([layout([[carousel, section('a')]])])).toEqual([
      layout([[carousel, section('a')]]),
    ]);
  });

  it('leads with a visible label as a header when the first row is unwrapped', () => {
    expect(
      render([
        layout([[layout([[section('a')], [section('b')]])], [section('c')]], {
          is_label_visible: true,
        }),
      ])
    ).toEqual([
      header('Panels'),
      section('a'),
      spacer,
      section('b'),
      layout([[section('c')]]),
    ]);
  });

  it('unwraps a layout in a layout, and keeps one holding a single block as that block', () => {
    expect(
      render([
        layout([[layout([[section('a')]]), section('b')]]),
        layout([[layout([[section('c'), section('d')]]), section('e')]]),
      ])
    ).toEqual([
      layout([[section('a'), section('b')]]),
      section('c'),
      spacer,
      section('d'),
      spacer,
      section('e'),
    ]);
  });

  it('unwraps a layout two levels inside a container', () => {
    expect(
      render([
        layout([
          [
            container('Panel', [
              section('a'),
              layout([[section('b'), section('c')]]),
            ]),
          ],
        ]),
      ])
    ).toEqual([
      layout([
        [container('Panel', [section('a'), section('b'), section('c')])],
      ]),
    ]);
  });

  it('unwraps a container two levels inside a layout, and its row with it', () => {
    expect(
      render([
        container('Section', [
          layout([[container('Panel', [section('a')]), section('b')]]),
        ]),
      ])
    ).toEqual([
      container('Section', [
        { type: 'header', text: plain('Panel') },
        section('a'),
        section('b'),
      ]),
    ]);
  });

  it('counts a table inside a layout toward the message cell budget', () => {
    const cells = SLACK_LIMITS.tableCellCharsPerMessage / 2 + 1;
    const [kept, held] = render([table(cells), layout([[table(cells)]])]);
    expect(kept?.type).toBe('table');
    expect(held?.type === 'layout' && held.rows[0]!.items[0]!.block.type).toBe(
      'rich_text'
    );
  });

  it('counts a layout with every block nested in it, and unwraps it to fit the message', () => {
    // 1 layout + 3 containers + 3 × 10 children = 34 each.
    const heavy = () =>
      layout([
        Array.from({ length: 3 }, (_, index) =>
          container(
            `P${index}`,
            Array.from({ length: SLACK_LIMITS.containerChildBlocks }, () =>
              section('x')
            )
          )
        ),
      ]);
    const blocks = render([heavy(), heavy()]);
    expect(blocks.map(({ type }) => type)).toEqual([
      'layout',
      'container',
      'container',
      'container',
    ]);

    // Unwrapping this container's layout takes it past ten children, so it
    // would count 12 at the top level rather than 4.
    const holding = container('Held', [
      ...Array.from({ length: 9 }, (_, index) => section(`h${index}`)),
      layout([[section('a'), section('b')]]),
    ]);
    const dividers = Array.from({ length: 13 }, (): SlackBlock => ({
      type: 'divider',
    }));
    expect(render([heavy(), ...dividers, holding])).toEqual([
      ...heavy().rows[0]!.items.map(({ block }) => block),
      ...dividers,
      holding,
    ]);
  });

  it('keeps the upload of an image inside a container inside a layout', () => {
    const { assets } = renderPostable(
      { type: 'view', body: [{ type: 'chart' }] },
      {
        renderText: ({ type }) => type,
        renderMarkdown: ({ type }) => type,
        renderSlack: (node, collector?: SlackAssetCollector) => [
          layout([
            [
              container('Chart', [
                {
                  type: 'image',
                  alt_text: 'chart',
                  slack_file: { ref: collector!.allocate(node, 'chart') },
                },
              ]),
            ],
          ]),
        ],
      } satisfies SlackEnvelopeDispatcher<{ type: string }>,
      { collectAssets: true }
    );
    expect(assets.map(({ ref }) => ref)).toEqual(['asset-0']);
  });
});

describe('slackLayout', () => {
  it('puts one untitled block in an item, and titled blocks in a container', () => {
    expect(
      slackLayout('Panels', [
        [
          { blocks: [section('a')], width: 'wide' },
          { title: 'B', blocks: [section('b'), section('c')] },
        ],
      ])
    ).toEqual([
      {
        type: 'layout',
        label: 'Panels',
        rows: [
          {
            items: [
              { block: section('a'), width: 'wide' },
              {
                block: {
                  ...container('B', [section('b'), section('c')]),
                  title: { ...plain('B'), emoji: true },
                },
              },
            ],
          },
        ],
      },
    ]);
  });

  it('unwraps in place a row with an untitled cell of several blocks', () => {
    expect(
      slackLayout('Panels', [
        [{ blocks: [section('a')] }],
        [{ blocks: [section('b'), section('c')] }, { blocks: [section('d')] }],
      ])
    ).toEqual([
      layout([[section('a')]]),
      section('b'),
      section('c'),
      section('d'),
    ]);
  });

  it('is nothing with no cells, or its label as a header when visible', () => {
    expect(slackLayout('Panels', [])).toEqual([]);
    expect(slackLayout('Panels', [[]], { is_label_visible: true })).toEqual([
      header('Panels'),
    ]);
  });
});
