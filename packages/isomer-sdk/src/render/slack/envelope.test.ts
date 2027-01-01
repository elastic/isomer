/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { DefaultPackTypes } from '../../define/primitive_module';
import type {
  CaptionNode,
  FixtureNode,
  GroupNode,
  MarkdownNode,
} from '../../testing/sdk.fixtures';
import {
  fixtureDefinitions,
  markdownPrimitive,
} from '../../testing/sdk.fixtures';
import { createPrimitiveDispatcher } from '../primitive_dispatch';

import type { SlackAssetCollector } from './assets';
import type {
  SlackBlock,
  SlackRichTextBlockElement,
  SlackRichTextList,
  SlackRichTextSection,
} from './blocks';
import { SLACK_LIMITS } from './blocks';
import type { SlackEnvelopeDispatcher } from './envelope';
import { renderPostable } from './postable.fixtures';

interface SlackPackTypes extends DefaultPackTypes {
  slackBlock: SlackBlock;
  slackCollector: SlackAssetCollector;
}

const degradingDispatcher = (
  options: { collectAssets?: boolean } = {}
): SlackEnvelopeDispatcher<FixtureNode> =>
  createPrimitiveDispatcher<FixtureNode, SlackPackTypes>(fixtureDefinitions, {
    ...(options.collectAssets
      ? { isSlackAssetType: (type: string) => type === 'chart' }
      : {}),
  });

const richTextOf = (value: object): string =>
  'text' in value && typeof value.text === 'string'
    ? value.text
    : 'elements' in value && Array.isArray(value.elements)
      ? value.elements.map(richTextOf).join('')
      : '';

const textOf = (blocks: readonly SlackBlock[]): string =>
  blocks
    .map((block) =>
      block.type === 'section' ? (block.text?.text ?? '') : richTextOf(block)
    )
    .join('\n');

const section = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

const fieldSection = (text: string): SlackBlock => ({
  type: 'section',
  fields: [{ type: 'mrkdwn', text }],
});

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

describe('Slack envelope baseUrl', () => {
  const recording = () => {
    const seen: unknown[] = [];
    const dispatcher: SlackEnvelopeDispatcher<{ type: string }> = {
      renderText: (node) => node.type,
      renderMarkdown: (node) => node.type,
      renderSlack: (_node, _collector, options) => {
        seen.push(options);
        return [];
      },
    };
    return { dispatcher, seen };
  };
  const composition = {
    type: 'composition' as const,
    body: [{ type: 'a' }, { type: 'b' }],
  };

  it('hands baseUrl to the dispatcher for every node', () => {
    const { dispatcher, seen } = recording();
    renderPostable(composition, dispatcher, {
      baseUrl: 'https://kibana.example/',
    });
    expect(seen).toEqual([
      { baseUrl: 'https://kibana.example/' },
      { baseUrl: 'https://kibana.example/' },
    ]);
  });

  it('throws INVALID_BASE_URL before rendering for a base that is not absolute http', () => {
    const { dispatcher, seen } = recording();
    expect(() =>
      renderPostable(composition, dispatcher, { baseUrl: '/app' })
    ).toThrow(
      expect.objectContaining({ name: 'IsomerError', code: 'INVALID_BASE_URL' })
    );
    expect(seen).toEqual([]);
  });
});

describe('Slack envelope transforms', () => {
  it('opens with the body in the blocks and the fallback text when heading is false', () => {
    const { text, blocks } = renderPostable(
      {
        type: 'composition',
        title: 'Checkout',
        subtitle: 'last 15m',
        body: [{ type: 'a' }],
      },
      dispatcherFor([[section('A')]]),
      { heading: false }
    );
    expect(blocks).toEqual([section('A')]);
    expect(text).toBe('a');
  });

  it('shows a dash in an empty table cell, which Slack rejects', () => {
    const { blocks } = renderPostable(
      { type: 'composition', body: [{ type: 'a' }] },
      dispatcherFor([
        [
          {
            type: 'table',
            rows: [
              [cell(''), cell('Errors')],
              [cell('payments'), cell('')],
            ],
          },
        ],
      ])
    );
    expect(blocks).toEqual([
      {
        type: 'table',
        rows: [
          [cell('—'), cell('Errors')],
          [cell('payments'), cell('—')],
        ],
      },
    ]);
  });

  it('posts the blocks as rendered, with no divider or spacer around level headers or a trailing actions block', () => {
    const heading = (text: string): SlackBlock => ({
      type: 'header',
      text: { type: 'plain_text', text, emoji: true },
      level: 2,
    });
    const actions: SlackBlock = {
      type: 'actions',
      elements: [
        {
          type: 'button',
          action_id: 'open',
          text: { type: 'plain_text', text: 'Open' },
        },
      ],
    };
    const body = [
      heading('What happened'),
      section('A'),
      heading('Impact'),
      section('B'),
      section('C'),
      fieldSection('D'),
      fieldSection('E'),
      actions,
    ];
    const { blocks } = renderPostable(
      { type: 'composition', title: 'Investigation', body: [{ type: 'a' }] },
      dispatcherFor([body])
    );
    expect(blocks).toEqual([
      {
        type: 'header',
        text: { type: 'plain_text', text: 'Investigation', emoji: true },
        level: 1,
      },
      ...body,
    ]);
  });

  it('produces a valid header for a title over the header limit', () => {
    const { blocks } = renderPostable(
      {
        type: 'composition',
        title: 'T'.repeat(SLACK_LIMITS.headerTextChars + 1),
        body: [],
      },
      dispatcherFor([])
    );
    const [header] = blocks;
    expect(header?.type === 'header' && header.text.text).toHaveLength(
      SLACK_LIMITS.headerTextChars
    );
  });

  it('elides overflow past the block budget and appends a notice', () => {
    const count = SLACK_LIMITS.blocksPerMessage + 5;
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: Array.from({ length: count }, (_, index) => ({
          type: `n${index}`,
        })),
      },
      dispatcherFor(
        Array.from({ length: count }, (_, index) => [section(`N${index}`)])
      )
    );
    expect(blocks.length).toBe(SLACK_LIMITS.blocksPerMessage);
    const last = blocks[blocks.length - 1];
    expect(last?.type).toBe('context');
  });

  it('drops asset uploads whose placeholder blocks were budgeted out', () => {
    const filler = SLACK_LIMITS.blocksPerMessage + 2;
    const { blocks, assets } = renderPostable(
      {
        type: 'composition',
        body: [
          ...Array.from({ length: filler }, () => ({
            type: 'note' as const,
            body: 'n',
          })),
          { type: 'chart' as const, label: 'Series' },
        ],
      },
      degradingDispatcher({ collectAssets: true }),
      { collectAssets: true }
    );
    expect(assets).toEqual([]);
    expect(
      blocks.some(
        (block) => block.type === 'image' && block.slack_file?.ref !== undefined
      )
    ).toBe(false);
  });

  it('degrades a primitive with no slack renderer, preserving its content', () => {
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: [{ type: 'caption', body: 'Aside' } satisfies CaptionNode],
      },
      degradingDispatcher()
    );
    expect(textOf(blocks)).toContain('Aside');
  });

  it('degrades a non-renderable child inside a container that renders its siblings', () => {
    // The container's own `slack` renderer returns a non-empty array for the
    // note, so nothing above it can notice the caption was dropped. Degrading
    // has to happen inside the recursion.
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: [
          {
            type: 'group',
            items: [
              { type: 'note', body: 'Rendered' },
              { type: 'caption', body: 'Degraded' },
            ],
          } satisfies GroupNode,
        ],
      },
      degradingDispatcher()
    );
    const text = textOf(blocks);
    expect(text).toContain('Rendered');
    expect(text).toContain('Degraded');
  });

  it('keeps a node hidden from slack out of the output, including via the fallback', () => {
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: [
          {
            type: 'caption',
            body: 'Hidden',
            surfaces: ['text'],
          } satisfies CaptionNode,
        ],
      },
      degradingDispatcher()
    );
    expect(textOf(blocks)).not.toContain('Hidden');
  });

  it('does not inject markdown when a slack renderer legitimately renders nothing', () => {
    // `group` has a slack renderer; its only child is hidden from slack, so it
    // returns []. That is "rendered, empty", not "cannot render", and must not
    // be back-filled from markdown — which would leak the hidden child.
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: [
          {
            type: 'group',
            items: [
              { type: 'note', body: 'HiddenFromSlack', surfaces: ['text'] },
            ],
          } satisfies GroupNode,
        ],
      },
      degradingDispatcher()
    );
    expect(textOf(blocks)).not.toContain('HiddenFromSlack');
  });

  it('degrades a node with no slack renderer through its markdown', () => {
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: [{ type: 'caption', body: 'Aside' } satisfies CaptionNode],
      },
      degradingDispatcher()
    );
    expect(textOf(blocks)).toContain('Aside');
  });

  it('keeps every character of a long node it degrades, top level or nested', () => {
    // Slack's section text maximum is 3000: https://docs.slack.dev/reference/block-kit/blocks/section-block
    const body = `${'a'.repeat(3000)}${'b'.repeat(3000)}c`;
    const { blocks } = renderPostable(
      {
        type: 'composition',
        body: [
          { type: 'caption', body } satisfies CaptionNode,
          {
            type: 'group',
            items: [
              { type: 'note', body: 'n' },
              { type: 'caption', body },
            ],
          } satisfies GroupNode,
        ],
      },
      degradingDispatcher()
    );
    expect(textOf(blocks).split(body)).toHaveLength(3);
  });

  it('clamps the alt text it records for an upload, not just the block', () => {
    const label = 'L'.repeat(SLACK_LIMITS.imageAltTextChars + 50);
    const { assets } = renderPostable(
      { type: 'composition', body: [{ type: 'chart', label }] },
      degradingDispatcher({ collectAssets: true }),
      { collectAssets: true }
    );
    expect(assets).toHaveLength(1);
    expect(assets[0]?.altText.length).toBeLessThanOrEqual(
      SLACK_LIMITS.imageAltTextChars
    );
  });
});

describe('Slack envelope mrkdwn clamping', () => {
  const clamped = (text: string): string => {
    const [block] = renderPostable(
      { type: 'composition', body: [{ type: 'n' }] },
      dispatcherFor([[section(text)]])
    ).blocks;
    return block?.type === 'section' ? (block.text?.text ?? '') : '';
  };
  const max = SLACK_LIMITS.sectionTextChars;

  it('cuts before a link rather than inside it', () => {
    const text = `${'a'.repeat(max - 10)} <https://x.test/long/path|label> tail`;
    expect(clamped(text)).toBe(`${'a'.repeat(max - 10)}…`);
  });

  it('cuts before an entity rather than inside it', () => {
    const text = `${'a'.repeat(max - 3)}&amp;&amp;`;
    expect(clamped(text)).toBe(`${'a'.repeat(max - 3)}…`);
  });

  it('leaves formatting marks as they fall', () => {
    const output = clamped(`*${'b '.repeat(max)}*`);
    expect(output.length).toBeLessThanOrEqual(max);
    expect(output.endsWith(' b…')).toBe(true);
  });

  it('does not treat an intraword underscore as an opener', () => {
    const output = clamped(`snake_case ${'w'.repeat(max)}`);
    expect(output.endsWith('…')).toBe(true);
  });
});

describe('Slack envelope fallback text', () => {
  it('escapes the default text render as mrkdwn', () => {
    const { text } = renderPostable(
      { type: 'composition', title: 'A <b> & c', body: [] },
      dispatcherFor([])
    );
    expect(text).toBe('A &lt;B&gt; &amp; C');
  });

  it('passes a host-supplied text through as mrkdwn', () => {
    const { text } = renderPostable(
      { type: 'composition', body: [] },
      dispatcherFor([]),
      {
        text: '*bold* <https://x.test|x>',
      }
    );
    expect(text).toBe('*bold* <https://x.test|x>');
  });

  it('reads a markdown node as plain text, not CommonMark', () => {
    const { text } = renderPostable(
      {
        type: 'composition',
        title: 'T',
        body: [
          {
            type: 'markdown',
            text: '**bold** and _it_ and [a <link>](https://x.co)',
          },
        ],
      },
      createPrimitiveDispatcher<MarkdownNode, SlackPackTypes>([
        markdownPrimitive,
      ])
    );
    expect(text).toBe('T\n\nbold and it and a &lt;link&gt; (https://x.co)');
  });
});

describe('pack-authored rich text', () => {
  const max = SLACK_LIMITS.sectionTextChars;
  const sectionOf = (text: string): SlackRichTextSection => ({
    type: 'rich_text_section',
    elements: [{ type: 'text', text }],
  });
  const textOf = (element: SlackRichTextBlockElement): string =>
    element.type === 'rich_text_list'
      ? ''
      : element.elements
          .map((inline) => ('text' in inline ? (inline.text ?? '') : ''))
          .join('');
  const fitted = (element: SlackRichTextBlockElement): SlackBlock[] =>
    renderPostable(
      { type: 'composition', body: [{ type: 'a' }] },
      dispatcherFor([[{ type: 'rich_text', elements: [element] }]])
    ).blocks;

  it('keeps an element within the limit as is', () => {
    const element = sectionOf('x'.repeat(max));
    expect(fitted(element)).toEqual([
      { type: 'rich_text', elements: [element] },
    ]);
  });

  it('splits a section past the limit into adjacent sections of one block', () => {
    const text = 'x'.repeat(max * 2 + 1);
    const [block, ...rest] = fitted(sectionOf(text));
    expect(rest).toEqual([]);
    const parts = block?.type === 'rich_text' ? block.elements : [];
    expect(parts.map(({ type }) => type)).toEqual([
      'rich_text_section',
      'rich_text_section',
      'rich_text_section',
    ]);
    expect(parts.every((part) => textOf(part).length <= max)).toBe(true);
    expect(parts.map(textOf).join('')).toBe(text);
  });

  it('keeps a list as is', () => {
    const list: SlackRichTextList = {
      type: 'rich_text_list',
      style: 'bullet',
      elements: [sectionOf('x'.repeat(max + 1))],
    };
    expect(fitted(list)).toEqual([{ type: 'rich_text', elements: [list] }]);
  });
});
