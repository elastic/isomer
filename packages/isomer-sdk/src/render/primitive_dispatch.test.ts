/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { ValidationError } from '../composition/validation_error';
import { definePrimitive } from '../define/primitive_module';
import { md } from '../render/markdown/builder';
import { renderMarkdownEnvelope } from '../render/markdown/envelope';
import { createSlackAssetCollector } from '../render/slack/assets';
import type { SlackBlock } from '../render/slack/blocks';
import { slackContainer } from '../render/slack/container';
import { pie } from '../render/slack/data_visualization.fixtures';
import { renderSlackEnvelope } from '../render/slack/envelope';
import { slackFallbackOf, slackWithFallback } from '../render/slack/fallback';
import { link } from '../render/slack/format';
import { gfmToSlackBlocks } from '../render/slack/markdown_content';
import type {
  CaptionNode,
  ChartNode,
  FixtureNode,
  InkPackTypes,
  StackNode,
} from '../testing/sdk.fixtures';
import { fixtureDefinitions } from '../testing/sdk.fixtures';

import { createPrimitiveDispatcher } from './primitive_dispatch';

const dispatcher = () =>
  createPrimitiveDispatcher<FixtureNode>(fixtureDefinitions, {
    label: 'sdk.fixture',
    isSlackAssetType: (type) => type === 'chart',
  });

describe('createPrimitiveDispatcher', () => {
  it('throws on duplicate primitive types', () => {
    const [note] = fixtureDefinitions;
    expect(() => createPrimitiveDispatcher([note!, note!])).toThrow(
      'duplicate primitive type "note" registered'
    );
  });

  it('prefixes the duplicate-type error with the dispatcher label', () => {
    const [note] = fixtureDefinitions;
    expect(() =>
      createPrimitiveDispatcher([note!, note!], { label: 'sdk.fixture' })
    ).toThrow('sdk.fixture: duplicate primitive type "note" registered');
  });

  it('throws on an unknown primitive type', () => {
    expect(() =>
      dispatcher().getDefinition({ type: 'missing' } as unknown as FixtureNode)
    ).toThrow('Unknown primitive type "missing"');
  });

  it('identifies unknown-type failures by name and code', () => {
    try {
      dispatcher().getDefinition({ type: 'missing' } as unknown as FixtureNode);
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        name: 'IsomerError',
        code: 'UNKNOWN_PRIMITIVE_TYPE',
      });
    }
  });

  it('names the node type on a schema failure in the node itself', () => {
    const errors: ValidationError[] = [];
    dispatcher().validate(
      { type: 'stack', items: 'none' } as unknown as FixtureNode,
      'body[0]',
      errors
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      path: 'body[0].items',
      nodeType: 'stack',
    });
  });

  it('leaves a child of unknown type unnamed, not its container', () => {
    const errors: ValidationError[] = [];
    dispatcher().validate(
      { type: 'stack', items: [{ type: '' }] } as unknown as FixtureNode,
      'body[0]',
      errors
    );
    expect(errors).toEqual([
      { path: 'body[0].items[0].type', message: 'must be a non-empty string' },
    ]);
  });

  it('lists the declared fields on an unknown key', () => {
    const errors: ValidationError[] = [];
    dispatcher().validate(
      { type: 'note', body: 'Hi', extra: 1 } as unknown as FixtureNode,
      'body[0]',
      errors
    );
    expect(errors).toEqual([
      {
        path: 'body[0]',
        message: 'has unrecognized key(s): extra; its fields are body',
        nodeType: 'note',
      },
    ]);
  });

  it('degrades a primitive with no slack renderer through its markdown', () => {
    const blocks = dispatcher().renderSlack({
      type: 'caption',
      body: 'Aside',
    } satisfies CaptionNode);
    expect(blocks).toEqual(gfmToSlackBlocks('Aside'));
  });

  it('degrades builder content through its tree, not the string translator', () => {
    const builtNote = definePrimitive<TaggedNote>({
      type: 'note',
      catalog: {
        type: 'note',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({ type: z.literal('note'), body: z.string() }),
      renderers: {
        react: (node) => node.body,
        text: (node) => node.body,
        markdown: (node) => md.paragraph(md.strong(node.body)),
      },
    });
    expect(
      createPrimitiveDispatcher<TaggedNote>([builtNote]).renderSlack({
        type: 'note',
        body: '_x_',
      })
    ).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [{ type: 'text', text: '_x_', style: { bold: true } }],
          },
        ],
      },
    ]);
  });

  it('renders nothing, not its markdown, when sanitize drops a node with a slack renderer', () => {
    const droppedNote = definePrimitive<TaggedNote>({
      type: 'note',
      catalog: {
        type: 'note',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({ type: z.literal('note'), body: z.string() }),
      sanitize: () => null,
      renderers: {
        react: (node) => node.body,
        text: (node) => node.body,
        markdown: (node) => md.paragraph(node.body),
        slack: (node) => ({
          type: 'section',
          text: { type: 'mrkdwn', text: node.body },
        }),
      },
    });
    const dispatch = createPrimitiveDispatcher<TaggedNote>([droppedNote]);
    const node: TaggedNote = { type: 'note', body: 'Hidden' };
    expect(dispatch.renderSlack(node)).toEqual([]);
    expect(dispatch.renderOn('slack', node, {})).toBeUndefined();
  });

  // The envelope only ever sees a container's own output, so a child that
  // degraded to nothing here could not be recovered downstream.
  it('degrades a child with no slack renderer nested inside a container', () => {
    const caption = { type: 'caption', body: 'Aside' } satisfies CaptionNode;
    const nested = dispatcher().renderSlack({
      type: 'stack',
      items: [caption],
    } satisfies StackNode);
    expect(nested).toEqual(dispatcher().renderSlack(caption));
    expect(nested).not.toEqual([]);
  });

  it('swaps a slack asset type for an image block when a collector is present', () => {
    const collector = createSlackAssetCollector();
    const blocks = dispatcher().renderSlack(
      { type: 'chart', label: 'Series' } satisfies ChartNode,
      collector
    );
    expect(blocks).toEqual([
      {
        type: 'image',
        alt_text: 'Series',
        slack_file: { ref: 'asset-0' },
      },
    ]);
    expect(collector.requests).toHaveLength(1);
  });
});

interface TaggedNote {
  type: 'note';
  body: string;
}

interface TaggedStack {
  type: 'stack';
  items: TaggedNote[];
}

const taggedNote = (tag: string) =>
  definePrimitive<TaggedNote>({
    type: 'note',
    catalog: {
      type: 'note',
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: {},
    },
    examples: [],
    schema: z.object({ type: z.literal('note'), body: z.string() }),
    renderers: {
      react: (node) => node.body,
      text: (node) => `${tag}:${node.body}`,
      markdown: (node) => md.paragraph(node.body),
    },
  });

const taggedStack = definePrimitive<TaggedStack>({
  type: 'stack',
  catalog: {
    type: 'stack',
    purpose: '',
    useWhen: [],
    avoidWhen: [],
    example: {},
  },
  examples: [],
  schema: z.object({ type: z.literal('stack') }),
  renderers: {
    react: () => null,
    text: (node, { scope }) =>
      node.items.map((item) => scope.renderText(item)).join('|'),
    markdown: () => [],
  },
});

interface LinkCard {
  type: 'linkCard';
  href: string;
}

interface LinkNote {
  type: 'linkNote';
  href: string;
}

interface ViaRenderOn {
  type: 'viaRenderOn';
  child: LinkCard;
}

const linkCatalog = (type: string) => ({
  type,
  purpose: '',
  useWhen: [],
  avoidWhen: [],
  example: {},
});

const linkCard = definePrimitive<LinkCard>({
  type: 'linkCard',
  catalog: linkCatalog('linkCard'),
  examples: [],
  schema: z.object({ type: z.literal('linkCard'), href: z.string() }),
  renderers: {
    react: () => null,
    text: () => '',
    markdown: () => [],
    slack: ({ href }, { baseUrl }) => ({
      type: 'section',
      text: { type: 'mrkdwn', text: link(href, 'card', baseUrl) },
    }),
  },
});

const linkNote = definePrimitive<LinkNote>({
  type: 'linkNote',
  catalog: linkCatalog('linkNote'),
  examples: [],
  schema: z.object({ type: z.literal('linkNote'), href: z.string() }),
  renderers: {
    react: () => null,
    text: () => '',
    markdown: ({ href }) => md.paragraph(md.link('note', href)),
  },
});

describe('slack baseUrl', () => {
  const baseUrl = 'https://kibana.example/';
  const linking = () =>
    createPrimitiveDispatcher<FixtureNode | LinkCard | LinkNote>([
      ...fixtureDefinitions,
      linkCard,
      linkNote,
    ]);
  const card = { type: 'linkCard', href: '/app/a' } satisfies LinkCard;
  const note = { type: 'linkNote', href: '/app/b' } satisfies LinkNote;
  const group = {
    type: 'group',
    items: [card, note],
  } as unknown as FixtureNode;
  const urls = (blocks: readonly unknown[]): string[] =>
    JSON.stringify(blocks).match(/https:\/\/kibana\.example\/[^"|>]*/g) ?? [];

  it('reaches a renderer, the markdown fallback, and children rendered through scope', () => {
    expect(urls(linking().renderSlack(group, undefined, { baseUrl }))).toEqual([
      'https://kibana.example/app/a',
      'https://kibana.example/app/b',
    ]);
  });

  it('reaches a child rendered through scope.renderOn', () => {
    const viaRenderOn = definePrimitive<ViaRenderOn>({
      type: 'viaRenderOn',
      catalog: linkCatalog('viaRenderOn'),
      examples: [],
      schema: z.object({ type: z.literal('viaRenderOn') }),
      renderers: {
        react: () => null,
        text: () => '',
        markdown: () => [],
        slack: ({ child }, { scope }) =>
          scope.renderOn('slack', child, {}) ?? [],
      },
    });
    const blocks = createPrimitiveDispatcher<LinkCard | ViaRenderOn>([
      linkCard,
      viaRenderOn,
    ]).renderSlack({ type: 'viaRenderOn', child: card }, undefined, {
      baseUrl,
    });
    expect(urls(blocks)).toEqual(['https://kibana.example/app/a']);
  });

  it('leaves relative links unlinked without a baseUrl', () => {
    expect(urls(linking().renderSlack(group))).toEqual([]);
  });
});

describe("scope.renderOn('slack', …)", () => {
  interface Via {
    type: 'via';
    items: FixtureNode[];
  }
  const via = definePrimitive<Via>({
    type: 'via',
    catalog: linkCatalog('via'),
    examples: [],
    schema: z.object({ type: z.literal('via') }),
    renderers: {
      react: () => null,
      text: () => '',
      markdown: () => [],
      slack: ({ items }, { collector, scope }) =>
        items.flatMap((item) => {
          const rendered = scope.renderOn(
            'slack',
            item,
            collector === undefined ? {} : { collector }
          );
          return rendered === undefined
            ? []
            : ((Array.isArray(rendered)
                ? rendered
                : [rendered]) as SlackBlock[]);
        }),
    },
  });
  const composed = () =>
    createPrimitiveDispatcher<FixtureNode | Via>([...fixtureDefinitions, via], {
      isSlackAssetType: (type) => type === 'chart',
    });
  const items: FixtureNode[] = [
    { type: 'caption', body: 'hello' },
    { type: 'chart', label: 'Series' },
  ];
  const viaRenderOn = { type: 'via', items } satisfies Via;
  const viaRenderSlack = { type: 'group', items } as unknown as FixtureNode;

  it('degrades a child with no slack renderer through its Markdown, as scope.renderSlack does', () => {
    const blocks = composed().renderSlack(viaRenderOn);
    expect(blocks).toEqual(composed().renderSlack(viaRenderSlack));
    expect(JSON.stringify(blocks)).toContain('hello');
    expect(JSON.stringify(blocks)).toContain('Series');
  });

  it('swaps a Slack asset type for its picture with a collector, as scope.renderSlack does', () => {
    const onCollector = createSlackAssetCollector();
    const slackCollector = createSlackAssetCollector();
    const blocks = composed().renderSlack(viaRenderOn, onCollector);
    expect(blocks).toEqual(
      composed().renderSlack(viaRenderSlack, slackCollector)
    );
    expect(blocks.at(-1)).toEqual({
      type: 'image',
      alt_text: 'Series',
      slack_file: { ref: 'asset-0' },
    });
    expect(onCollector.requests).toHaveLength(1);
  });

  it('draws a node with no slack renderer from the dispatcher too, and leaves out a hidden one', () => {
    const dispatch = composed();
    expect(
      dispatch.renderOn('slack', { type: 'chart', label: 'S' }, {})
    ).toEqual(dispatch.renderSlack({ type: 'chart', label: 'S' }));
    expect(
      dispatch.renderOn(
        'slack',
        { type: 'caption', body: 'x', surfaces: ['text'] },
        {}
      )
    ).toBeUndefined();
  });
});

describe('markdown baseUrl', () => {
  interface AppLink {
    type: 'appLink';
    app: string;
  }
  // As a host pack resolves an app route: only against a base, else dropped.
  const appLink = definePrimitive<AppLink>({
    type: 'appLink',
    catalog: linkCatalog('appLink'),
    examples: [],
    schema: z.object({ type: z.literal('appLink'), app: z.string() }),
    renderers: {
      react: () => null,
      text: () => '',
      markdown: ({ app }, { baseUrl }) =>
        baseUrl === undefined
          ? []
          : md.paragraph(md.link(app, new URL(`app/${app}`, baseUrl).href)),
    },
  });
  const viaRenderOn = definePrimitive<ViaRenderOn>({
    type: 'viaRenderOn',
    catalog: linkCatalog('viaRenderOn'),
    examples: [],
    schema: z.object({ type: z.literal('viaRenderOn') }),
    renderers: {
      react: () => null,
      text: () => '',
      markdown: ({ child }, { scope }) =>
        scope.renderOn('markdown', child, {}) ?? [],
    },
  });
  const baseUrl = 'https://kibana.example/s/team/';
  const linking = () =>
    createPrimitiveDispatcher<FixtureNode | AppLink | ViaRenderOn>([
      ...fixtureDefinitions,
      appLink,
      viaRenderOn,
    ]);
  const group = {
    type: 'group',
    items: [
      { type: 'appLink', app: 'security' },
      {
        type: 'viaRenderOn',
        child: { type: 'appLink', app: 'discover' },
      },
    ],
  } as unknown as FixtureNode;
  const composition = { type: 'view' as const, body: [group] };

  it('reaches a renderer and children rendered through scope', () => {
    expect(renderMarkdownEnvelope(composition, linking(), { baseUrl })).toBe(
      '[security](https://kibana.example/s/team/app/security)\n\n' +
        '[discover](https://kibana.example/s/team/app/discover)'
    );
  });

  it('reaches the markdown a node without a slack renderer degrades through', () => {
    expect(
      JSON.stringify(linking().renderSlack(group, undefined, { baseUrl }))
    ).toContain('https://kibana.example/s/team/app/security');
  });

  it('leaves the renderer without a base when none is given', () => {
    expect(renderMarkdownEnvelope(composition, linking())).toBe('');
    expect(linking().renderMarkdown(group)).toBe('');
  });

  it('throws INVALID_BASE_URL for a base that is not an absolute http URL', () => {
    expect(() =>
      renderMarkdownEnvelope({ type: 'view', body: [] }, linking(), {
        baseUrl: '/s/team',
      })
    ).toThrow('Markdown baseUrl must be an absolute http or https URL');
    expect(() =>
      linking().renderMarkdown(group, { baseUrl: 'javascript:alert(1)' })
    ).toThrow(expect.objectContaining({ code: 'INVALID_BASE_URL' }));
  });
});

describe('slack nativeFallback', () => {
  interface Drawn {
    type: 'drawn';
  }
  const sentence = {
    type: 'section',
    text: { type: 'mrkdwn', text: 'Sales rose.' },
  } as const;
  const table = {
    type: 'section',
    text: { type: 'mrkdwn', text: 'Mon | 1' },
  } as const;
  const drawn = definePrimitive<Drawn>({
    type: 'drawn',
    catalog: linkCatalog('drawn'),
    examples: [],
    schema: z.object({ type: z.literal('drawn') }),
    renderers: {
      react: () => null,
      text: () => '',
      markdown: () => [],
      slack: () => [sentence, slackWithFallback(pie(), [table])],
    },
  });
  // In a group, so the kind has to reach a child rendered through scope.
  const render = (nativeFallback?: 'table' | 'summary' | 'none') =>
    renderSlackEnvelope(
      {
        type: 'view',
        body: [
          { type: 'group', items: [{ type: 'drawn' }] } as unknown as Drawn,
        ],
      },
      createPrimitiveDispatcher<FixtureNode | Drawn>([
        ...fixtureDefinitions,
        drawn,
      ]),
      { heading: false, ...(nativeFallback && { nativeFallback }) }
    );

  it('applies nativeFallback to dispatcher.renderOn output', () => {
    const dispatch = createPrimitiveDispatcher<Drawn>([drawn]);
    const blocks = dispatch.renderOn(
      'slack',
      { type: 'drawn' },
      { nativeFallback: 'summary' }
    ) as SlackBlock[];
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual(sentence);
    expect(slackFallbackOf(blocks[1]!)).toEqual([]);
    const defaults = dispatch.renderOn(
      'slack',
      { type: 'drawn' },
      {}
    ) as SlackBlock[];
    expect(slackFallbackOf(defaults[1]!)).toEqual([table]);
  });

  it('honors child options on a scope created without options', () => {
    interface Panel {
      type: 'panel';
    }
    const panel = definePrimitive<Panel>({
      type: 'panel',
      catalog: linkCatalog('panel'),
      examples: [],
      schema: z.object({ type: z.literal('panel') }),
      renderers: {
        react: () => null,
        text: () => '',
        markdown: () => [],
        slack: (_, { scope }) =>
          scope.renderOn(
            'slack',
            { type: 'drawn' },
            {
              nativeFallback: 'summary',
            }
          ) ?? [],
      },
    });
    const blocks = createPrimitiveDispatcher<Panel | Drawn>([
      drawn,
      panel,
    ]).renderSlack({ type: 'panel' });
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual(sentence);
    expect(slackFallbackOf(blocks[1]!)).toEqual([]);
  });

  it.each([
    [undefined, [sentence, table]],
    ['table', [sentence, table]],
    ['summary', [sentence]],
    ['none', []],
  ] as const)(
    'posts the chart natively, and with %s its fallback is %j',
    (kind, fallback) => {
      const { blocks, withoutNativeBlocks } = render(kind);
      expect(blocks).toEqual([sentence, pie()]);
      expect(withoutNativeBlocks?.blocks ?? []).toEqual(fallback);
    }
  );

  it.each([
    ['table', [sentence.type, 'image'], 1],
    ['summary', [sentence.type], 0],
    ['none', [], 0],
  ] as const)(
    'with %s, puts its picture in place of a chart the host uploads pictures for, or leaves it out',
    (nativeFallback, types, uploads) => {
      const { blocks, withoutNativeBlocks } = renderSlackEnvelope(
        { type: 'view', body: [{ type: 'drawn' }] },
        createPrimitiveDispatcher<Drawn>([drawn], {
          isSlackAssetType: (type) => type === 'drawn',
        }),
        { heading: false, collectAssets: true, nativeFallback }
      );
      const posted = (all: SlackBlock[] = []) => all.map(({ type }) => type);
      expect(posted(blocks)).toEqual([sentence.type, 'data_visualization']);
      expect(posted(withoutNativeBlocks?.blocks)).toEqual(types);
      expect(withoutNativeBlocks?.assets).toHaveLength(uploads);
    }
  );

  it.each(['summary', 'none'] as const)(
    'keeps a sibling’s blocks in the group with %s',
    (nativeFallback) => {
      const { withoutNativeBlocks } = renderSlackEnvelope(
        {
          type: 'view',
          body: [
            {
              type: 'group',
              items: [{ type: 'drawn' }, { type: 'note', body: 'Aside' }],
            } as unknown as Drawn,
          ],
        },
        createPrimitiveDispatcher<FixtureNode | Drawn>([
          ...fixtureDefinitions,
          drawn,
        ]),
        { heading: false, nativeFallback }
      );
      expect(withoutNativeBlocks?.blocks).toContainEqual({
        type: 'section',
        text: { type: 'mrkdwn', text: 'Aside' },
      });
    }
  );

  it('applies to a child rendered through scope.renderOn into a container', () => {
    interface Panel {
      type: 'panel';
    }
    const panel = definePrimitive<Panel>({
      type: 'panel',
      catalog: linkCatalog('panel'),
      examples: [],
      schema: z.object({ type: z.literal('panel') }),
      renderers: {
        react: () => null,
        text: () => '',
        markdown: () => [],
        slack: (_, { scope }) => {
          const child = scope.renderOn('slack', { type: 'drawn' }, {}) ?? [];
          return slackContainer(
            'Panel',
            (Array.isArray(child) ? child : [child]) as SlackBlock[]
          );
        },
      },
    });
    const [container] = createPrimitiveDispatcher<Panel | Drawn>([
      drawn,
      panel,
    ]).renderSlack({ type: 'panel' }, undefined, {
      nativeFallback: 'summary',
    });
    expect(container).toEqual(
      expect.objectContaining({ child_blocks: [sentence] })
    );
  });
});

describe('RenderScope', () => {
  it('renders a child owned by another pack without ambient dispatcher state', () => {
    const composed = createPrimitiveDispatcher<TaggedStack | TaggedNote>([
      taggedStack,
      taggedNote('a'),
    ]);
    expect(
      composed.renderText({
        type: 'stack',
        items: [{ type: 'note', body: 'hello' }],
      })
    ).toBe('a:hello');
  });

  it('embeds a child as content, printing authored source as written', () => {
    const catalog = {
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: {},
    };
    const listStack = definePrimitive<TaggedStack>({
      type: 'stack',
      catalog: { type: 'stack', ...catalog },
      examples: [],
      schema: z.object({ type: z.literal('stack') }),
      renderers: {
        react: () => null,
        text: () => '',
        markdown: (node, { scope }) =>
          md.list(node.items.map((item) => scope.renderMarkdownContent(item))),
      },
    });
    const builtNote = definePrimitive<TaggedNote>({
      type: 'note',
      catalog: { type: 'note', ...catalog },
      examples: [],
      schema: z.object({ type: z.literal('note'), body: z.string() }),
      renderers: {
        react: (node) => node.body,
        text: (node) => node.body,
        markdown: (node) => md.paragraph(node.body),
      },
    });
    const authoredNote = definePrimitive<TaggedNote>({
      ...builtNote,
      renderers: {
        ...builtNote.renderers,
        markdown: (node) => md.authored(node.body),
      },
    });
    const items = [
      { type: 'note' as const, body: 'line1\nline2' },
      { type: 'note' as const, body: '*b*' },
    ];

    const withAuthored = createPrimitiveDispatcher<TaggedStack | TaggedNote>([
      listStack,
      authoredNote,
    ]);
    expect(withAuthored.renderMarkdown({ type: 'stack', items })).toBe(
      '- line1\n  line2\n- *b*'
    );

    const withContent = createPrimitiveDispatcher<TaggedStack | TaggedNote>([
      listStack,
      builtNote,
    ]);
    expect(withContent.renderMarkdown({ type: 'stack', items })).toBe(
      '- line1 line2\n- \\*b\\*'
    );
    expect(withContent.renderMarkdown(items[1]!)).toBe('\\*b\\*');

    const hidden = { type: 'note' as const, body: 'x', surfaces: ['text'] };
    expect(
      withContent.renderMarkdown({ type: 'stack', items: [hidden, items[1]!] })
    ).toBe('- \\*b\\*');
  });

  it('does not leak a nested dispatcher into the outer render', () => {
    let nested = '';
    const inner = createPrimitiveDispatcher<TaggedNote>([taggedNote('inner')]);
    const probingNote = definePrimitive<TaggedNote>({
      type: 'note',
      catalog: {
        type: 'note',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({ type: z.literal('note'), body: z.string() }),
      renderers: {
        react: (node) => node.body,
        text: (node) => {
          nested = inner.renderText({ type: 'note', body: 'child' });
          return `outer:${node.body}`;
        },
        markdown: (node) => md.paragraph(node.body),
      },
    });
    const outer = createPrimitiveDispatcher<TaggedStack | TaggedNote>([
      taggedStack,
      probingNote,
    ]);
    expect(
      outer.renderText({
        type: 'stack',
        items: [{ type: 'note', body: 'parent' }],
      })
    ).toBe('outer:parent');
    expect(nested).toBe('inner:child');
    expect(inner.renderText({ type: 'note', body: 'again' })).toBe(
      'inner:again'
    );
  });

  it('threads the frame theme through renderSnapshot as env.theme', () => {
    interface SwatchNode {
      type: 'swatch';
    }
    const swatch = definePrimitive<SwatchNode, InkPackTypes>({
      type: 'swatch',
      catalog: {
        type: 'swatch',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'swatch' },
      },
      examples: [{ type: 'swatch' }],
      schema: z.object({ type: z.literal('swatch') }),
      renderers: {
        react: (_node, { theme }) => theme?.ink ?? 'none',
        text: () => '',
        markdown: () => [],
      },
    });
    const swatchDispatcher = createPrimitiveDispatcher<
      SwatchNode,
      InkPackTypes
    >([swatch]);

    expect(
      swatchDispatcher.renderSnapshot(
        { type: 'swatch' },
        {},
        { ink: '#fff' },
        'k'
      )
    ).toBe('#fff');
    expect(
      swatchDispatcher.renderSnapshot({ type: 'swatch' }, {}, undefined, 'k')
    ).toBe('none');
  });
});

describe('slack asset swap', () => {
  interface PicNode {
    type: 'pic';
    src: string;
  }
  const pic = (
    sanitize: (node: PicNode) => PicNode | null,
    text: () => string
  ) =>
    createPrimitiveDispatcher<PicNode>(
      [
        definePrimitive<PicNode>({
          type: 'pic',
          catalog: {
            type: 'pic',
            purpose: '',
            useWhen: [],
            avoidWhen: [],
            example: { type: 'pic', src: '/a.png' },
          },
          examples: [{ type: 'pic', src: '/a.png' }],
          schema: z.object({ type: z.literal('pic'), src: z.string() }),
          sanitize,
          renderers: { react: () => null, text, markdown: () => [] },
        }),
      ],
      { isSlackAssetType: () => true }
    );

  it('allocates the sanitized node', () => {
    const collector = createSlackAssetCollector();
    pic(
      (node) => ({ ...node, src: '#' }),
      () => 'alt'
    ).renderSlack({ type: 'pic', src: 'javascript:x' }, collector);
    expect(collector.requests[0]?.node).toEqual({ type: 'pic', src: '#' });
  });

  it('runs the sanitizer once, rendering alt text from the node it allocates', () => {
    const collector = createSlackAssetCollector();
    let calls = 0;
    pic(
      (node) => ({ ...node, src: `${node.src}#${++calls}` }),
      () => 'alt'
    ).renderSlack({ type: 'pic', src: 'x' }, collector);
    expect(calls).toBe(1);
    expect(collector.requests[0]?.node).toEqual({ type: 'pic', src: 'x#1' });
  });

  it('allocates nothing for a node its sanitizer drops', () => {
    const collector = createSlackAssetCollector();
    const dispatch = pic(
      () => null,
      () => 'alt'
    );
    const node: PicNode = { type: 'pic', src: 'x' };
    expect(dispatch.renderSlack(node, collector)).toEqual([]);
    expect(dispatch.renderOn('slack', node, { collector })).toBeUndefined();
    expect(collector.requests).toEqual([]);
  });

  it('keeps a node hidden from snapshot as its Markdown, since no picture can be drawn', () => {
    const collector = createSlackAssetCollector();
    pic(
      (node) => node,
      () => 'alt'
    ).renderSlack(
      { type: 'pic', src: 'x', surfaces: ['slack', 'markdown'] } as PicNode,
      collector
    );
    expect(collector.requests).toEqual([]);
  });

  describe('with a slack renderer', () => {
    const chart = slackWithFallback(pie(), [{ type: 'divider' }]);
    const drawing = (slack: () => SlackBlock[]) => {
      let sanitized = 0;
      const dispatch = createPrimitiveDispatcher<PicNode>(
        [
          definePrimitive<PicNode>({
            type: 'pic',
            catalog: {
              type: 'pic',
              purpose: '',
              useWhen: [],
              avoidWhen: [],
              example: { type: 'pic', src: '/a.png' },
            },
            examples: [{ type: 'pic', src: '/a.png' }],
            schema: z.object({ type: z.literal('pic'), src: z.string() }),
            sanitize: (node) => {
              sanitized += 1;
              return node;
            },
            renderers: {
              react: () => null,
              text: () => 'alt',
              markdown: () => [],
              slack,
            },
          }),
        ],
        { isSlackAssetType: () => true }
      );
      const collector = createSlackAssetCollector();
      const render = () =>
        dispatch.renderSlack({ type: 'pic', src: 'x' }, collector);
      return { render, collector, sanitized: () => sanitized };
    };
    const picture = {
      type: 'image',
      alt_text: 'alt',
      slack_file: { ref: 'asset-0' },
    };

    it('keeps what the renderer returns, with the picture as the fallback of each block that carries one', () => {
      const text = { type: 'divider' } as const;
      const { render, collector, sanitized } = drawing(() => [text, chart]);
      const blocks = render() as SlackBlock[];
      expect(JSON.parse(JSON.stringify(blocks))).toEqual([text, pie()]);
      expect(sanitized()).toBe(1);
      expect(slackFallbackOf(blocks[0]!)).toBeUndefined();
      expect(slackFallbackOf(blocks[1]!)).toEqual([picture]);
      expect(collector.requests).toHaveLength(1);
    });

    it('takes the picture when no block the renderer returns carries a fallback', () => {
      expect(drawing(() => [{ type: 'divider' }]).render()).toEqual([picture]);
    });
  });

  it('falls back to the type for an empty alt text', () => {
    const [block] = pic(
      (node) => node,
      () => ''
    ).renderSlack({ type: 'pic', src: 'x' }, createSlackAssetCollector());
    expect(block).toMatchObject({ alt_text: 'pic' });
  });
});

describe('slack pictures inside a container with no slack renderer', () => {
  const chart = { type: 'chart', label: 'Series' } satisfies ChartNode;
  const note = { type: 'note', body: 'Note' } satisfies FixtureNode;
  const caption = { type: 'caption', body: 'Aside' } satisfies CaptionNode;
  const noteBlock = {
    type: 'section',
    text: { type: 'mrkdwn', text: 'Note' },
  };
  const picture = (ref = 'asset-0') => ({
    type: 'image',
    alt_text: 'Series',
    slack_file: { ref },
  });
  const stack = (
    items: FixtureNode[],
    surfaces?: StackNode['surfaces']
  ): StackNode => ({ type: 'stack', items, ...(surfaces && { surfaces }) });
  const render = (node: FixtureNode) => {
    const collector = createSlackAssetCollector();
    const blocks = dispatcher().renderSlack(node, collector);
    return { blocks, requests: collector.requests };
  };
  const markdownBlocks = (node: FixtureNode) =>
    gfmToSlackBlocks(dispatcher().renderMarkdown(node));

  it('collects an asset child', () => {
    const { blocks, requests } = render(stack([chart]));
    expect(blocks).toEqual([picture()]);
    expect(requests).toEqual([
      expect.objectContaining({ ref: 'asset-0', node: chart }),
    ]);
  });

  it('gives each child its own output, in children() order', () => {
    const { blocks, requests } = render(stack([note, chart, caption, chart]));
    expect(blocks).toEqual([
      noteBlock,
      picture(),
      ...gfmToSlackBlocks('Aside'),
      picture('asset-1'),
    ]);
    expect(requests).toHaveLength(2);
  });

  it('reaches a picture through nested containers', () => {
    const { blocks } = render(
      stack([stack([note, stack([chart])]), { type: 'group', items: [chart] }])
    );
    expect(blocks).toEqual([noteBlock, picture(), picture('asset-1')]);
  });

  it('keeps the Markdown without a collector, or without a picture to collect', () => {
    const mixed = stack([note, chart]);
    expect(dispatcher().renderSlack(mixed)).toEqual(markdownBlocks(mixed));
    for (const node of [
      stack([note, caption]),
      stack([note, { ...chart, surfaces: ['slack', 'markdown'] }]),
      stack([note, stack([chart], ['markdown'])]),
    ]) {
      const { blocks, requests } = render(node);
      expect(blocks).toEqual(markdownBlocks(node));
      expect(requests).toEqual([]);
    }
  });

  it('renders nothing for a hidden child or container', () => {
    expect(
      render(
        stack([
          chart,
          { ...note, surfaces: ['markdown'] },
          { ...chart, surfaces: ['markdown', 'snapshot'] },
        ])
      )
    ).toMatchObject({ blocks: [picture()], requests: { length: 1 } });
    expect(render(stack([chart], ['markdown', 'snapshot']))).toEqual({
      blocks: [],
      requests: [],
    });
  });

  it('collects from a container shown on slack and snapshot alone', () => {
    expect(render(stack([chart], ['slack', 'snapshot'])).blocks).toEqual([
      picture(),
    ]);
  });

  describe('that has a title or a sanitizer', () => {
    interface PanelNode {
      type: 'panel';
      title?: string;
      items: FixtureNode[];
      surfaces?: NonNullable<StackNode['surfaces']>;
    }
    const panel = (
      options: {
        hasOwnContent?: (node: PanelNode) => boolean;
        sanitize?: (node: PanelNode) => PanelNode | null;
      } = {}
    ) =>
      createPrimitiveDispatcher<FixtureNode | PanelNode>(
        [
          ...fixtureDefinitions,
          definePrimitive<PanelNode>({
            type: 'panel',
            catalog: linkCatalog('panel'),
            examples: [],
            schema: z.object({ type: z.literal('panel') }),
            children: ({ items }) =>
              items.map((node, index) => ({ node, path: `items[${index}]` })),
            ...options,
            renderers: {
              react: () => null,
              text: () => '',
              markdown: ({ title, items }, { scope }) => [
                title ? md.heading(3, title) : [],
                items.map((item) => scope.renderMarkdownContent(item)),
              ],
            },
          }),
        ],
        { isSlackAssetType: (type) => type === 'chart' }
      );
    const titled = {
      type: 'panel',
      title: 'Impact',
      items: [note, chart],
    } satisfies PanelNode;

    it('keeps the whole Markdown when its title is declared', () => {
      const collector = createSlackAssetCollector();
      const dispatch = panel({ hasOwnContent: () => true });
      const expected = gfmToSlackBlocks('### Impact\n\nNote\n\nSeries');
      expect(dispatch.renderSlack(titled, collector)).toEqual(expected);
      expect(
        dispatch.renderSlack(
          { type: 'stack', items: [titled as unknown as FixtureNode] },
          collector
        )
      ).toEqual(expected);
      expect(collector.requests).toEqual([]);
    });

    it.each([
      ['undeclared', {}],
      ['misdeclared', { hasOwnContent: () => false }],
    ])('drops a %s title and collects pictures', (_, options) => {
      const dispatch = panel(options);
      for (const node of [titled, stack([titled as unknown as FixtureNode])]) {
        const collector = createSlackAssetCollector();
        expect(dispatch.renderSlack(node, collector)).toEqual([
          noteBlock,
          picture(),
        ]);
        expect(collector.requests).toEqual([
          expect.objectContaining({ ref: 'asset-0', node: chart }),
        ]);
      }
    });

    it('collects pictures when shown on slack but not markdown', () => {
      const collector = createSlackAssetCollector();
      expect(
        panel().renderSlack(
          { ...titled, surfaces: ['slack', 'snapshot'] },
          collector
        )
      ).toEqual([noteBlock, picture()]);
      expect(collector.requests).toHaveLength(1);
      expect(
        panel({ hasOwnContent: () => true }).renderSlack(
          { ...titled, surfaces: ['slack', 'snapshot'] },
          createSlackAssetCollector()
        )
      ).toEqual([]);
    });

    it('skips sanitizing a Markdown-hidden container without a collector', () => {
      let calls = 0;
      const dispatch = panel({
        sanitize: (node) => {
          calls += 1;
          return node;
        },
      });
      const node = { ...titled, surfaces: ['slack', 'snapshot'] } as PanelNode;
      expect(dispatch.renderSlack(node)).toEqual([]);
      expect(calls).toBe(0);
      expect(dispatch.renderSlack(node, createSlackAssetCollector())).toEqual([
        noteBlock,
        picture(),
      ]);
      expect(calls).toBe(1);
    });

    it('keeps the Markdown when hasOwnContent is true and no title is set', () => {
      const collector = createSlackAssetCollector();
      expect(
        panel({ hasOwnContent: () => true }).renderSlack(
          { type: 'panel', items: [chart] },
          collector
        )
      ).toEqual(gfmToSlackBlocks('Series'));
      expect(collector.requests).toEqual([]);
    });

    it('collects pictures from a container that wraps its children in a Markdown list', () => {
      let markdownCalls = 0;
      const list = definePrimitive<StackNode>({
        type: 'stack',
        catalog: linkCatalog('stack'),
        examples: [],
        schema: z.object({ type: z.literal('stack') }),
        children: ({ items }) =>
          items.map((node, index) => ({ node, path: `items[${index}]` })),
        renderers: {
          react: () => null,
          text: () => '',
          markdown: ({ items }, { scope }) => {
            markdownCalls += 1;
            return md.list(
              items.map((item) => scope.renderMarkdownContent(item))
            );
          },
        },
      });
      const dispatch = createPrimitiveDispatcher<FixtureNode>(
        [
          ...fixtureDefinitions.filter(
            (definition) => definition.type !== 'stack'
          ),
          list,
        ],
        { isSlackAssetType: (type) => type === 'chart' }
      );
      const collector = createSlackAssetCollector();
      expect(dispatch.renderSlack(stack([note, chart]), collector)).toEqual([
        noteBlock,
        picture(),
      ]);
      expect(collector.requests).toEqual([
        expect.objectContaining({ ref: 'asset-0', node: chart }),
      ]);
      expect(markdownCalls).toBe(0);
      expect(dispatch.renderMarkdown(stack([note, chart]))).toContain('- ');
    });

    it('sanitizes the container once, then renders what is left', () => {
      let calls = 0;
      const sanitize = (node: PanelNode) => {
        calls += 1;
        return { ...node, items: node.items.slice(1) };
      };
      const collector = createSlackAssetCollector();
      expect(
        panel({ sanitize }).renderSlack(
          { type: 'panel', items: [note, chart, caption] },
          collector
        )
      ).toEqual([picture(), ...gfmToSlackBlocks('Aside')]);
      expect(calls).toBe(1);
      expect(
        panel({ sanitize: () => null }).renderSlack(
          { type: 'panel', items: [chart] },
          collector
        )
      ).toEqual([]);
      expect(collector.requests).toHaveLength(1);
    });
  });

  it('carries baseUrl and nativeFallback to each child', () => {
    interface EnvNode {
      type: 'env';
    }
    const seen: unknown[] = [];
    const env = definePrimitive<EnvNode>({
      type: 'env',
      catalog: linkCatalog('env'),
      examples: [],
      schema: z.object({ type: z.literal('env') }),
      renderers: {
        react: () => null,
        text: () => '',
        markdown: (_, { baseUrl }) => md.paragraph(baseUrl ?? 'none'),
        slack: (_, { baseUrl, nativeFallback }) => {
          seen.push({ baseUrl, nativeFallback });
          return [];
        },
      },
    });
    const options = {
      baseUrl: 'https://kibana.example/',
      nativeFallback: 'summary',
    } as const;
    createPrimitiveDispatcher<FixtureNode>([...fixtureDefinitions, env], {
      isSlackAssetType: (type) => type === 'chart',
    }).renderSlack(
      stack([chart, { type: 'env' } as unknown as FixtureNode]),
      createSlackAssetCollector(),
      options
    );
    expect(seen).toEqual([options]);
  });
});
