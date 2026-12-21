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
  SlackButtonElement,
  SlackOptionObject,
  SlackPlainTextObject,
  SlackVideoBlock,
} from './blocks';
import { SLACK_LIMITS } from './blocks';
import type { SlackEnvelopeDispatcher } from './envelope';
import { renderSlackEnvelope } from './envelope';
import { SLACK_FIELD_LIMITS } from './field_limits';
import { slackLimitProblems } from './limit_problems';
import { renderPostable } from './postable.fixtures';

// Every number below is Slack's, read from https://docs.slack.dev/reference/block-kit, not from `SLACK_LIMITS`.

const plain = (text: string): SlackPlainTextObject => ({
  type: 'plain_text',
  text,
});

const option = (
  fields: Partial<SlackOptionObject> = {}
): SlackOptionObject => ({
  text: plain('o'),
  value: 'v',
  ...fields,
});

const URL_HEAD = 'https://a.test/';
const urlOf = (length: number): string =>
  URL_HEAD + 'x'.repeat(length - URL_HEAD.length);

const actions = (element: SlackActionElement): SlackBlock => ({
  type: 'actions',
  elements: [element],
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

const section = (text: string): SlackBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

const fieldSection = (text: string): SlackBlock => ({
  type: 'section',
  fields: [{ type: 'mrkdwn', text }],
});

const textOption = (text: string): SlackOptionObject => ({
  text: plain(text),
  value: 'v',
});

const long = 'x'.repeat(SLACK_LIMITS.optionTextChars + 1);

const button = (text: string): SlackButtonElement => ({
  type: 'button',
  text: plain(text),
});

const video = (fields: Partial<SlackVideoBlock>): SlackBlock => ({
  type: 'video',
  title: plain('V'),
  video_url: 'https://x.test/v',
  thumbnail_url: 'https://x.test/t.png',
  alt_text: 'V',
  ...fields,
});

const fitted = (block: SlackBlock): string => {
  const dispatcher: SlackEnvelopeDispatcher<{ type: string }> = {
    renderText: () => '',
    renderMarkdown: () => '',
    renderSlack: () => [block],
  };
  const result = renderSlackEnvelope(
    { type: 'view', body: [{ type: 'n' }] },
    dispatcher,
    { heading: false, text: 't' }
  );
  return JSON.stringify(result.blocks);
};

interface CharCase {
  name: string;
  /** Slack's maximum, as its docs give it. */
  max: number;
  /** How the envelope fits one past it: `clamp` ends in `…`, `cut` keeps `max` characters, `drop` removes it, `degrade` replaces the image with its alt text. */
  fit: 'clamp' | 'cut' | 'drop' | 'degrade';
  /** A block whose field holds `value`. */
  block: (value: string) => SlackBlock;
  /** The field's path in a problem message. */
  where: string;
  url?: boolean;
}

const charCases: CharCase[] = [
  // https://docs.slack.dev/reference/block-kit/blocks/header-block
  {
    name: 'header text',
    max: 150,
    fit: 'clamp',
    block: (text) => ({ type: 'header', text: plain(text) }),
    where: 'blocks[0] (header) text',
  },
  // https://docs.slack.dev/reference/block-kit/blocks/section-block
  {
    name: 'section text',
    max: 3000,
    fit: 'clamp',
    block: (text) => ({ type: 'section', text: { type: 'mrkdwn', text } }),
    where: 'blocks[0] (section) text',
  },
  {
    name: 'section field',
    max: 2000,
    fit: 'clamp',
    block: (text) => ({ type: 'section', fields: [{ type: 'mrkdwn', text }] }),
    where: 'blocks[0] (section) fields[0]',
  },
  // The context block page states no element limit and a text object allows 3000; Isomer holds context text to 2000.
  {
    name: 'context element',
    max: 2000,
    fit: 'clamp',
    block: (text) => ({
      type: 'context',
      elements: [{ type: 'mrkdwn', text }],
    }),
    where: 'blocks[0] (context) elements[0]',
  },
  // https://docs.slack.dev/reference/block-kit/blocks/image-block
  {
    name: 'image block image_url',
    max: 3000,
    fit: 'degrade',
    block: (url) => ({ type: 'image', image_url: url, alt_text: 'alt' }),
    where: 'blocks[0] (image) image_url',
    url: true,
  },
  {
    name: 'image block alt_text',
    max: 2000,
    fit: 'clamp',
    block: (alt) => ({
      type: 'image',
      image_url: 'https://a.test/i.png',
      alt_text: alt,
    }),
    where: 'blocks[0] (image) alt_text',
  },
  {
    name: 'image block title',
    max: 2000,
    fit: 'clamp',
    block: (title) => ({
      type: 'image',
      image_url: 'https://a.test/i.png',
      alt_text: 'alt',
      title: plain(title),
    }),
    where: 'blocks[0] (image) title',
  },
  // https://docs.slack.dev/reference/block-kit/block-elements/image-element
  {
    name: 'image element image_url',
    max: 3000,
    fit: 'degrade',
    block: (url) => ({
      type: 'context',
      elements: [{ type: 'image', image_url: url, alt_text: 'alt' }],
    }),
    where: 'blocks[0] (context) elements[0] image_url',
    url: true,
  },
  // https://docs.slack.dev/reference/block-kit/blocks/video-block ("less than" 200 and 50)
  ...(['title', 'description'] as const).map((field): CharCase => ({
    name: `video ${field}`,
    max: 199,
    fit: 'clamp',
    block: (text) => ({
      type: 'video',
      title: plain('t'),
      video_url: 'https://a.test/v',
      thumbnail_url: 'https://a.test/t.png',
      alt_text: 'v',
      [field]: plain(text),
    }),
    where: `blocks[0] (video) ${field}`,
  })),
  {
    name: 'video author_name',
    max: 49,
    fit: 'clamp',
    block: (author_name) => ({
      type: 'video',
      title: plain('t'),
      video_url: 'https://a.test/v',
      thumbnail_url: 'https://a.test/t.png',
      alt_text: 'v',
      author_name,
    }),
    where: 'blocks[0] (video) author_name',
  },
  // https://docs.slack.dev/reference/block-kit/blocks/container-block
  ...(['title', 'subtitle'] as const).map((field): CharCase => ({
    name: `container ${field}`,
    max: 150,
    fit: 'clamp',
    block: (text) => ({
      type: 'container',
      title: plain('t'),
      [field]: plain(text),
      child_blocks: [{ type: 'divider' }],
    }),
    where: `blocks[0] (container) ${field}`,
  })),
  {
    name: 'container icon alt_text',
    max: 2000,
    fit: 'clamp',
    block: (alt) => ({
      type: 'container',
      title: plain('t'),
      icon: { type: 'image', image_url: 'https://a.test/i.png', alt_text: alt },
      child_blocks: [{ type: 'divider' }],
    }),
    where: 'blocks[0] (container) icon alt_text',
  },
  // https://docs.slack.dev/reference/block-kit/block-elements/button-element
  {
    name: 'button text',
    max: 75,
    fit: 'clamp',
    block: (text) => actions({ type: 'button', text: plain(text) }),
    where: 'blocks[0] (actions) elements[0] text',
  },
  {
    name: 'button value',
    max: 2000,
    fit: 'cut',
    block: (value) => actions({ type: 'button', text: plain('b'), value }),
    where: 'blocks[0] (actions) elements[0] value',
  },
  {
    name: 'button action_id',
    max: 255,
    fit: 'cut',
    block: (action_id) =>
      actions({ type: 'button', text: plain('b'), action_id }),
    where: 'blocks[0] (actions) elements[0] action_id',
  },
  {
    name: 'button url',
    max: 3000,
    fit: 'drop',
    block: (url) => actions({ type: 'button', text: plain('b'), url }),
    where: 'blocks[0] (actions) elements[0] url',
    url: true,
  },
  // https://docs.slack.dev/reference/block-kit/composition-objects/option-object
  ...(
    [
      ['text', 75, 'clamp'],
      ['description', 75, 'clamp'],
      ['value', 150, 'cut'],
      ['url', 3000, 'drop'],
    ] as const
  ).map(([field, max, fit]): CharCase => ({
    name: `option ${field}`,
    max,
    fit,
    block: (value) =>
      actions({
        type: 'overflow',
        action_id: 'a',
        options: [
          option({
            [field]:
              field === 'text' || field === 'description'
                ? plain(value)
                : value,
          }),
        ],
      }),
    where: `blocks[0] (actions) elements[0] options[0] ${field}`,
    url: field === 'url',
  })),
  // https://docs.slack.dev/reference/block-kit/block-elements/select-menu-element
  {
    name: 'select placeholder',
    max: 150,
    fit: 'clamp',
    block: (text) =>
      actions({
        type: 'static_select',
        action_id: 'a',
        placeholder: plain(text),
        options: [option()],
      }),
    where: 'blocks[0] (actions) elements[0] placeholder',
  },
  // https://docs.slack.dev/reference/block-kit/composition-objects/option-group-object
  ...(['static_select', 'multi_static_select'] as const).map(
    (type): CharCase => ({
      name: `${type} option group label`,
      max: 75,
      fit: 'clamp',
      block: (text) =>
        actions({
          type,
          action_id: 'a',
          option_groups: [{ label: plain(text), options: [option()] }],
        }),
      where: 'blocks[0] (actions) elements[0] option_groups[0] label',
    })
  ),
];

describe('Slack field character limits', () => {
  describe.each(charCases)('$name', ({ max, fit, block, where, url }) => {
    const value = (length: number): string =>
      url ? urlOf(length) : 'x'.repeat(length);

    it('passes the checker at the limit', () => {
      expect(
        slackLimitProblems({ text: 't', blocks: [block(value(max))] })
      ).toEqual([]);
    });

    it('fails the checker one past it', () => {
      expect(
        slackLimitProblems({ text: 't', blocks: [block(value(max + 1))] })
      ).toEqual([`${where} has ${max + 1} characters; Slack allows ${max}.`]);
    });

    it(`is fitted one past it (${fit})`, () => {
      const payload = fitted(block(value(max + 1)));
      expect(payload).not.toContain(value(max + 1));
      switch (fit) {
        case 'clamp':
          expect(payload).toContain(`${value(max - 1)}…`);
          break;
        case 'cut':
          expect(payload).toContain(`"${value(max)}"`);
          break;
        case 'drop':
          expect(payload).not.toContain(URL_HEAD);
          break;
        case 'degrade':
          expect(payload).not.toContain(URL_HEAD);
          expect(payload).toContain('"alt"');
          break;
      }
    });
  });
});

describe('Slack envelope field clamps', () => {
  it.each<[string, number, (text: string) => SlackBlock]>([
    [
      'header text',
      SLACK_LIMITS.headerTextChars,
      (text) => ({ type: 'header', text: plain(text) }),
    ],
    ['section text', SLACK_LIMITS.sectionTextChars, section],
    ['section field', SLACK_LIMITS.sectionFieldChars, fieldSection],
    [
      'accessory button text',
      SLACK_LIMITS.buttonTextChars,
      (text) => ({ ...section('S'), accessory: button(text) }),
    ],
    [
      'accessory image alt text',
      SLACK_LIMITS.imageAltTextChars,
      (text) => ({
        ...section('S'),
        accessory: {
          type: 'image',
          image_url: 'https://x.test/a.png',
          alt_text: text,
        },
      }),
    ],
    [
      'context text element',
      SLACK_LIMITS.contextElementChars,
      (text) => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] }),
    ],
    [
      'context image alt text',
      SLACK_LIMITS.imageAltTextChars,
      (text) => ({
        type: 'context',
        elements: [
          { type: 'image', image_url: 'https://x.test/a.png', alt_text: text },
        ],
      }),
    ],
    [
      'image alt text',
      SLACK_LIMITS.imageAltTextChars,
      (text) => ({
        type: 'image',
        image_url: 'https://x.test/a.png',
        alt_text: text,
      }),
    ],
    [
      'image title',
      SLACK_LIMITS.imageTitleChars,
      (text) => ({
        type: 'image',
        image_url: 'https://x.test/a.png',
        alt_text: 'A',
        title: plain(text),
      }),
    ],
    [
      'video title',
      SLACK_LIMITS.videoTitleChars,
      (text) => video({ title: plain(text) }),
    ],
    [
      'video description',
      SLACK_LIMITS.videoDescriptionChars,
      (text) => video({ description: plain(text) }),
    ],
    [
      'video author name',
      SLACK_LIMITS.videoAuthorNameChars,
      (text) => video({ author_name: text }),
    ],
    [
      'actions button text',
      SLACK_LIMITS.buttonTextChars,
      (text) => actions(button(text)),
    ],
    [
      'select placeholder',
      SLACK_LIMITS.placeholderChars,
      (text) =>
        actions({
          type: 'static_select',
          action_id: 's',
          placeholder: plain(text),
          options: [textOption('O')],
        }),
    ],
    [
      'option text',
      SLACK_LIMITS.optionTextChars,
      (text) =>
        actions({
          type: 'overflow',
          action_id: 'o',
          options: [textOption(text)],
        }),
    ],
    [
      'option description',
      SLACK_LIMITS.optionTextChars,
      (text) =>
        actions({
          type: 'radio_buttons',
          action_id: 'r',
          options: [{ ...textOption('O'), description: plain(text) }],
        }),
    ],
    [
      'option group label',
      SLACK_LIMITS.optionGroupLabelChars,
      (text) =>
        actions({
          type: 'static_select',
          action_id: 's',
          option_groups: [{ label: plain(text), options: [textOption('O')] }],
        }),
    ],
    [
      'grouped option text',
      SLACK_LIMITS.optionTextChars,
      (text) =>
        actions({
          type: 'static_select',
          action_id: 's',
          option_groups: [{ label: plain('G'), options: [textOption(text)] }],
        }),
    ],
  ])('clamps a pack-emitted %s to its limit', (_, limit, build) => {
    const { blocks } = renderPostable(
      { type: 'view', body: [{ type: 'a' }] },
      dispatcherFor([[build('x'.repeat(limit + 1))]])
    );
    const json = JSON.stringify(blocks);
    expect(json).toContain(`"${'x'.repeat(limit - 1)}…"`);
    expect(json).not.toContain('x'.repeat(limit));
  });

  it.each<[string, SlackActionElement]>([
    [
      'static_select',
      {
        type: 'static_select',
        action_id: 's',
        options: [textOption(long)],
        initial_option: textOption(long),
      },
    ],
    [
      'radio_buttons',
      {
        type: 'radio_buttons',
        action_id: 'r',
        options: [textOption(long)],
        initial_option: textOption(long),
      },
    ],
    [
      'multi_static_select',
      {
        type: 'multi_static_select',
        action_id: 'm',
        options: [textOption(long)],
        initial_options: [textOption(long)],
      },
    ],
    [
      'checkboxes',
      {
        type: 'checkboxes',
        action_id: 'c',
        options: [textOption(long)],
        initial_options: [textOption(long)],
      },
    ],
  ])('keeps a clamped %s initial option equal to its option', (_, element) => {
    const { blocks } = renderPostable(
      { type: 'view', body: [{ type: 'a' }] },
      dispatcherFor([[actions(element)]])
    );
    const [block] = blocks;
    const [clamped] = block?.type === 'actions' ? block.elements : [];
    const { options = [] } = clamped && 'options' in clamped ? clamped : {};
    const initial =
      clamped && 'initial_option' in clamped
        ? clamped.initial_option
        : clamped && 'initial_options' in clamped
          ? clamped.initial_options?.[0]
          : undefined;
    expect(options[0]?.text.text).toHaveLength(SLACK_LIMITS.optionTextChars);
    expect(initial).toEqual(options[0]);
  });
});

interface CountCase {
  name: string;
  max: number;
  block: (count: number) => SlackBlock;
  where: string;
  /** The largest count of the list anywhere in the fitted payload. */
  largest: (blocks: readonly SlackBlock[]) => number;
}

const options = (count: number): SlackOptionObject[] =>
  Array.from({ length: count }, (_, index) => option({ value: `v${index}` }));

const menuOptions = (blocks: readonly SlackBlock[]): number =>
  Math.max(
    ...blocks.flatMap((block) =>
      block.type === 'actions'
        ? block.elements.flatMap((element) =>
            'options' in element && element.options
              ? [element.options.length]
              : []
          )
        : []
    )
  );

const countCases: CountCase[] = [
  // https://docs.slack.dev/reference/block-kit/blocks/section-block
  {
    name: 'section fields',
    max: 10,
    block: (count) => ({
      type: 'section',
      fields: Array.from({ length: count }, () => ({
        type: 'mrkdwn' as const,
        text: 'f',
      })),
    }),
    where: 'blocks[0] (section) fields',
    largest: (blocks) =>
      Math.max(
        ...blocks.map((block) =>
          block.type === 'section' ? (block.fields?.length ?? 0) : 0
        )
      ),
  },
  // https://docs.slack.dev/reference/block-kit/blocks/context-block
  {
    name: 'context elements',
    max: 10,
    block: (count) => ({
      type: 'context',
      elements: Array.from({ length: count }, () => ({
        type: 'mrkdwn' as const,
        text: 'c',
      })),
    }),
    where: 'blocks[0] (context) elements',
    largest: (blocks) =>
      Math.max(
        ...blocks.map((block) =>
          block.type === 'context' ? block.elements.length : 0
        )
      ),
  },
  // https://docs.slack.dev/reference/block-kit/blocks/actions-block
  {
    name: 'actions elements',
    max: 25,
    block: (count) => ({
      type: 'actions',
      elements: Array.from({ length: count }, () => ({
        type: 'button' as const,
        text: plain('b'),
      })),
    }),
    where: 'blocks[0] (actions) elements',
    largest: (blocks) =>
      Math.max(
        ...blocks.map((block) =>
          block.type === 'actions' ? block.elements.length : 0
        )
      ),
  },
  // https://docs.slack.dev/reference/block-kit/block-elements/overflow-menu-element
  {
    name: 'overflow options',
    max: 5,
    block: (count) =>
      actions({ type: 'overflow', action_id: 'a', options: options(count) }),
    where: 'blocks[0] (actions) elements[0] options',
    largest: menuOptions,
  },
  // https://docs.slack.dev/reference/block-kit/block-elements/radio-button-group-element
  {
    name: 'radio button options',
    max: 10,
    block: (count) =>
      actions({
        type: 'radio_buttons',
        action_id: 'a',
        options: options(count),
      }),
    where: 'blocks[0] (actions) elements[0] options',
    largest: menuOptions,
  },
  // https://docs.slack.dev/reference/block-kit/block-elements/checkboxes-element
  {
    name: 'checkbox options',
    max: 10,
    block: (count) =>
      actions({ type: 'checkboxes', action_id: 'a', options: options(count) }),
    where: 'blocks[0] (actions) elements[0] options',
    largest: menuOptions,
  },
  // https://docs.slack.dev/reference/block-kit/block-elements/select-menu-element
  {
    name: 'select options',
    max: 100,
    block: (count) =>
      actions({
        type: 'static_select',
        action_id: 'a',
        options: options(count),
      }),
    where: 'blocks[0] (actions) elements[0] options',
    largest: menuOptions,
  },
  ...(['static_select', 'multi_static_select'] as const).map(
    (type): CountCase => ({
      name: `${type} option groups`,
      max: 100,
      block: (count) =>
        actions({
          type,
          action_id: 'a',
          option_groups: Array.from({ length: count }, (_, index) => ({
            label: plain('g'),
            options: [option({ value: `v${index}` })],
          })),
        }),
      where: 'blocks[0] (actions) elements[0] option_groups',
      largest: (blocks) =>
        Math.max(
          ...blocks.flatMap((block) =>
            block.type === 'actions'
              ? block.elements.map((element) =>
                  element.type === type
                    ? (element.option_groups?.length ?? 0)
                    : 0
                )
              : []
          )
        ),
    })
  ),
  // https://docs.slack.dev/reference/block-kit/composition-objects/option-group-object
  {
    name: 'option group options',
    max: 100,
    block: (count) =>
      actions({
        type: 'static_select',
        action_id: 'a',
        option_groups: [{ label: plain('g'), options: options(count) }],
      }),
    where: 'blocks[0] (actions) elements[0] option_groups[0] options',
    largest: (blocks) =>
      Math.max(
        ...blocks.flatMap((block) =>
          block.type === 'actions'
            ? block.elements.flatMap((element) =>
                element.type === 'static_select'
                  ? (element.option_groups ?? []).map(
                      (group) => group.options.length
                    )
                  : []
              )
            : []
        )
      ),
  },
  // https://docs.slack.dev/reference/block-kit/blocks/container-block
  {
    name: 'container child blocks',
    max: 10,
    block: (count) => ({
      type: 'container',
      title: plain('t'),
      child_blocks: Array.from({ length: count }, () => ({
        type: 'divider' as const,
      })),
    }),
    where: 'blocks[0] (container) child_blocks',
    largest: (blocks) =>
      Math.max(
        0,
        ...blocks.map((block) =>
          block.type === 'container' ? block.child_blocks.length : 0
        )
      ),
  },
  // https://docs.slack.dev/reference/block-kit/blocks/table-block
  {
    name: 'table rows',
    max: 100,
    block: (count) => ({
      type: 'table',
      rows: Array.from({ length: count }, () => [
        { type: 'raw_text' as const, text: 'c' },
      ]),
    }),
    where: 'blocks[0] (table) rows',
    largest: (blocks) =>
      Math.max(
        0,
        ...blocks.map((block) =>
          block.type === 'table' ? block.rows.length : 0
        )
      ),
  },
];

describe('Slack field count limits', () => {
  describe.each(countCases)('$name', ({ max, block, where, largest }) => {
    it('passes the checker at the limit', () => {
      expect(slackLimitProblems({ text: 't', blocks: [block(max)] })).toEqual(
        []
      );
    });

    it('fails the checker one past it', () => {
      expect(
        slackLimitProblems({ text: 't', blocks: [block(max + 1)] })
      ).toEqual([`${where} has ${max + 1}; Slack allows ${max}.`]);
    });

    it('is fitted one past it', () => {
      const blocks = JSON.parse(fitted(block(max + 1))) as SlackBlock[];
      expect(largest(blocks)).toBeLessThanOrEqual(max);
    });
  });
});

describe('Slack envelope count limits', () => {
  const mrkdwn = (text: string) => ({ type: 'mrkdwn' as const, text });
  const render = (blocks: SlackBlock[]) =>
    renderPostable(
      { type: 'view', body: [{ type: 'n' }] },
      dispatcherFor([blocks])
    ).blocks;

  it('splits a context past its element limit', () => {
    const elements = Array.from({ length: 12 }, (_, i) => mrkdwn(`c${i}`));
    const blocks = render([{ type: 'context', block_id: 'ctx', elements }]);
    expect(
      blocks.map((b) => b.type === 'context' && b.elements.length)
    ).toEqual([10, 2]);
    expect(blocks.map((b) => b.block_id)).toEqual(['ctx', undefined]);
  });

  it('splits section fields past the field limit, text staying on the first', () => {
    const fields = Array.from({ length: 12 }, (_, i) => mrkdwn(`f${i}`));
    const blocks = render([
      { type: 'section', text: mrkdwn('T'), fields },
    ]).filter((b) => b.type === 'section' && b.fields);
    expect(
      blocks.map(
        (b) => b.type === 'section' && [b.text?.text, b.fields?.length]
      )
    ).toEqual([
      ['T', 10],
      [undefined, 2],
    ]);
  });

  it('splits actions past the button limit', () => {
    const elements = Array.from({ length: 30 }, (_, i) => button(`b${i}`));
    const blocks = render([{ type: 'actions', elements }]).filter(
      (b) => b.type === 'actions'
    );
    expect(
      blocks.map((b) => b.type === 'actions' && b.elements.length)
    ).toEqual([25, 5]);
  });

  it('caps the options of a menu', () => {
    const options = Array.from({ length: 7 }, (_, i) => ({
      ...textOption(`o${i}`),
      value: `v${i}`,
    }));
    const [block] = render([
      {
        type: 'actions',
        elements: [{ type: 'overflow', action_id: 'a', options }],
      },
    ]).filter((b) => b.type === 'actions');
    expect(
      block?.type === 'actions' &&
        block.elements[0]?.type === 'overflow' &&
        block.elements[0].options
    ).toHaveLength(SLACK_LIMITS.optionsPerOverflow);
  });

  it('caps radio buttons and checkboxes at the choice limit', () => {
    const options = Array.from({ length: 12 }, (_, i) => ({
      ...textOption(`o${i}`),
      value: `v${i}`,
    }));
    const [block] = render([
      {
        type: 'actions',
        elements: [
          {
            type: 'checkboxes',
            action_id: 'c',
            options,
            initial_options: [options[11]!],
          },
        ],
      },
    ]).filter((b) => b.type === 'actions');
    const [element] = block?.type === 'actions' ? block.elements : [];
    expect(
      element?.type === 'checkboxes' && [
        element.options.length,
        element.initial_options,
      ]
    ).toEqual([SLACK_LIMITS.optionsPerChoice, undefined]);
  });

  it.each(['static_select', 'multi_static_select'] as const)(
    'fits a %s option group and keeps an initial option from it',
    (type) => {
      // Slack's option label maximum is 75: https://docs.slack.dev/reference/block-kit/composition-objects/option-object
      const grouped = { ...textOption('o'), value: 'v'.repeat(151) };
      const initial =
        type === 'static_select'
          ? { initial_option: grouped }
          : { initial_options: [grouped] };
      const [block] = render([
        {
          type: 'actions',
          elements: [
            {
              type,
              action_id: 's',
              option_groups: [
                { label: plain('g'.repeat(76)), options: [grouped] },
              ],
              ...initial,
            },
          ],
        },
      ]).filter((b) => b.type === 'actions');
      const [element] = block?.type === 'actions' ? block.elements : [];
      const fitted = { ...grouped, value: 'v'.repeat(150) };
      expect(element).toMatchObject({
        option_groups: [
          { label: { text: `${'g'.repeat(74)}…` }, options: [fitted] },
        ],
        ...(type === 'static_select'
          ? { initial_option: fitted }
          : { initial_options: [fitted] }),
      });
    }
  );

  it('drops an image whose URL is past the URL limit', () => {
    const image_url = `https://x.test/${'a'.repeat(SLACK_LIMITS.imageUrlChars)}`;
    const blocks = render([{ type: 'image', image_url, alt_text: 'chart' }]);
    expect(blocks).toEqual([{ type: 'context', elements: [mrkdwn('chart')] }]);
  });

  it('keeps every block exactly at its limits', () => {
    const image_url = `https://x.test/${'a'.repeat(SLACK_LIMITS.imageUrlChars - 15)}`;
    expect(image_url).toHaveLength(SLACK_LIMITS.imageUrlChars);
    const options = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...textOption(`o${i}`),
        value: `v${i}`,
      }));
    const input: SlackBlock[] = [
      { type: 'image', image_url, alt_text: 'chart' },
      {
        type: 'context',
        elements: Array.from({ length: SLACK_LIMITS.contextElements }, (_, i) =>
          mrkdwn(`c${i}`)
        ),
      },
      {
        type: 'section',
        fields: Array.from({ length: SLACK_LIMITS.fieldsPerSection }, (_, i) =>
          mrkdwn(`f${i}`)
        ),
      },
      {
        type: 'actions',
        elements: [
          ...Array.from(
            { length: SLACK_LIMITS.buttonsPerActions - 2 },
            (_, i) => button(`b${i}`)
          ),
          {
            type: 'overflow',
            action_id: 'o',
            options: options(SLACK_LIMITS.optionsPerOverflow),
          },
          {
            type: 'checkboxes',
            action_id: 'c',
            options: options(SLACK_LIMITS.optionsPerChoice),
          },
        ],
      },
    ];
    const output = render(input).filter(
      (block) =>
        block.type !== 'divider' && !(block.type === 'section' && block.text)
    );
    expect(output).toEqual(input);
  });

  it('degrades a context image element past the URL limit to its alt text, or drops it', () => {
    const image_url = `https://x.test/${'a'.repeat(SLACK_LIMITS.imageUrlChars)}`;
    expect(
      render([
        {
          type: 'context',
          elements: [
            { type: 'image', image_url, alt_text: 'chart' },
            { type: 'image', image_url, alt_text: '' },
            mrkdwn('note'),
          ],
        },
      ])
    ).toEqual([
      { type: 'context', elements: [mrkdwn('chart'), mrkdwn('note')] },
    ]);
    expect(
      render([
        {
          type: 'context',
          elements: [{ type: 'image', image_url, alt_text: '' }],
        },
      ])
    ).toEqual([]);
  });

  it('cuts option values and action ids, and drops a URL past its limit', () => {
    const long = (n: number) => 'v'.repeat(n + 1);
    const [block] = render([
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: plain('Go'),
            action_id: long(SLACK_LIMITS.actionIdChars),
            value: long(SLACK_LIMITS.buttonValueChars),
            url: `https://x.test/${long(SLACK_LIMITS.urlChars)}`,
          },
          {
            type: 'static_select',
            action_id: 's',
            options: [
              {
                ...textOption('A'),
                value: long(SLACK_LIMITS.optionValueChars),
              },
            ],
            initial_option: {
              ...textOption('A'),
              value: long(SLACK_LIMITS.optionValueChars),
            },
          },
        ],
      },
    ]).filter((b) => b.type === 'actions');
    const [go, select] = block?.type === 'actions' ? block.elements : [];
    expect(go).toEqual({
      type: 'button',
      text: plain('Go'),
      action_id: 'v'.repeat(SLACK_LIMITS.actionIdChars),
      value: 'v'.repeat(SLACK_LIMITS.buttonValueChars),
    });
    const value = 'v'.repeat(SLACK_LIMITS.optionValueChars);
    expect(select?.type === 'static_select' && select.options?.[0]?.value).toBe(
      value
    );
    expect(
      select?.type === 'static_select' && select.initial_option?.value
    ).toBe(value);
  });

  it('keeps the alt text of a section accessory past the URL limit', () => {
    const image_url = `https://x.test/${'a'.repeat(SLACK_LIMITS.imageUrlChars)}`;
    const blocks = render([
      {
        type: 'section',
        text: mrkdwn('T'),
        accessory: { type: 'image', image_url, alt_text: 'chart' },
      },
    ]);
    expect(blocks).toEqual([
      { type: 'section', text: mrkdwn('T') },
      { type: 'context', elements: [mrkdwn('chart')] },
    ]);
  });

  it('caps option groups and the options in each', () => {
    const group = (g: number) => ({
      label: plain(`g${g}`),
      options: Array.from({ length: 101 }, (_, i) => ({
        ...textOption(`o${i}`),
        value: `g${g}o${i}`,
      })),
    });
    const [block] = render([
      {
        type: 'actions',
        elements: [
          {
            type: 'static_select',
            action_id: 's',
            option_groups: Array.from({ length: 101 }, (_, g) => group(g)),
          },
        ],
      },
    ]).filter((b) => b.type === 'actions');
    const [select] = block?.type === 'actions' ? block.elements : [];
    const groups =
      select?.type === 'static_select' ? (select.option_groups ?? []) : [];
    expect(groups).toHaveLength(SLACK_LIMITS.optionGroupsPerSelect);
    expect(groups.every(({ options }) => options.length === 100)).toBe(true);
  });

  it('replaces an initial option with the emitted option of its value', () => {
    const emitted = { ...textOption('Shown'), value: 'v1' };
    const [block] = render([
      {
        type: 'actions',
        elements: [
          {
            type: 'static_select',
            action_id: 's',
            option_groups: [{ label: plain('g'), options: [emitted] }],
            initial_option: { ...textOption('Different'), value: 'v1' },
          },
        ],
      },
    ]).filter((b) => b.type === 'actions');
    const [select] = block?.type === 'actions' ? block.elements : [];
    expect(select?.type === 'static_select' && select.initial_option).toEqual(
      emitted
    );
  });

  it('splits one actions block into consecutive blocks with nothing between them', () => {
    const elements = Array.from({ length: 626 }, (_, i) => button(`b${i}`));
    const blocks = render([section('lead'), { type: 'actions', elements }]);
    const actions = blocks.filter((b) => b.type === 'actions');
    expect(actions).toHaveLength(26);
    expect(blocks).toEqual([section('lead'), ...actions]);
    expect(
      actions.reduce(
        (sum, b) => sum + (b.type === 'actions' ? b.elements.length : 0),
        0
      )
    ).toBe(626);
  });
});

describe('SLACK_FIELD_LIMITS', () => {
  it('covers every limit but the message-wide and structural ones', () => {
    const kinds: ReadonlyArray<{
      chars?: Readonly<Record<string, { limit: string }>>;
      counts?: Readonly<Record<string, string>>;
    }> = Object.values(SLACK_FIELD_LIMITS);
    const named = new Set(
      kinds.flatMap(({ chars = {}, counts = {} }) => [
        ...Object.values(chars).map(({ limit }) => limit),
        ...Object.values(counts),
      ])
    );
    const rest = [
      'blocksPerMessage',
      'fallbackTextChars',
      'tableCellCharsPerMessage',
      'tableColumns',
      'dataTableCellCharsPerMessage',
      'dataTableColumns',
      'dataTablePageSize',
      'richTextListMaxIndent',
      'dataVisualizationsPerMessage',
      // A chart's labels are matched across it, so `data_visualization.ts` checks them rather than cutting them.
      'dataVisualizationLabelChars',
      'dataVisualizationAxisLabelChars',
      'dataVisualizationSeries',
      'dataVisualizationPoints',
    ];
    expect([...named, ...rest].sort()).toEqual(
      Object.keys(SLACK_LIMITS).sort()
    );
  });
});
