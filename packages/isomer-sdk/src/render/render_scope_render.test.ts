/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { AnySurfaceName } from '../composition/body_node_base';
import type { MarkdownContent } from '../define/markdown_content';
import {
  definePrimitive,
  type PackTypes,
  type PrimitiveNode,
  type RenderScope,
  type SurfaceMap,
} from '../define/primitive_module';
import type { SurfaceDefinition } from '../define/surface_definition';
import type { InkPackTypes } from '../testing/sdk.fixtures';

import { md, serializeMarkdown } from './markdown/builder';
import {
  createPrimitiveDispatcher,
  type PrimitiveDispatcher,
} from './primitive_dispatch';
import { createSlackAssetCollector } from './slack/assets';
import type { SlackBlock } from './slack/blocks';

declare module '../define/primitive_module' {
  interface RenderScope<T extends PackTypes, TNode extends PrimitiveNode> {
    readonly testAugmentation?: { pack: T; node: TNode };
  }
}

interface ProbeNode {
  type: 'probe';
  body: string;
  surfaces?: AnySurfaceName[];
}

interface BoxNode {
  type: 'box';
  items: PrimitiveNode[];
  /** Renders each child with an `anchors: false` context instead of the parent's. */
  reset?: boolean;
}

const assertOutputs = (
  react: RenderScope<InkPackTypes, PrimitiveNode, 'react'>,
  text: RenderScope<InkPackTypes, PrimitiveNode, 'text'>,
  markdown: RenderScope<InkPackTypes, PrimitiveNode, 'markdown'>,
  slack: RenderScope<InkPackTypes, PrimitiveNode, 'slack'>
): void => {
  const node = { type: 'probe' };
  const drawn: ReactNode = react.render!(node, { context: {} });
  const printed: string = text.render!(node);
  const content: MarkdownContent = markdown.render!(node, { baseUrl: 'x' });
  const blocks: readonly SlackBlock[] = slack.render!(node, {
    nativeFallback: 'summary',
  });
  // @ts-expect-error `text` renders a string
  const wrong: number = text.render!(node);
  // @ts-expect-error `markdown` takes no `context`
  markdown.render!(node, { context: {} });
  expect([drawn, printed, content, blocks, wrong]).toBeDefined();
};

// A dispatcher, and a scope written by hand, still fit a scope typed for any surface.
const assertUnboundFits = (
  dispatcher: PrimitiveDispatcher<PrimitiveNode, InkPackTypes>
): RenderScope<InkPackTypes>[] => {
  const handWritten: RenderScope<InkPackTypes> = { ...dispatcher };
  const bound: RenderScope<InkPackTypes, PrimitiveNode, 'react'> = {
    ...dispatcher,
    render: () => null,
  };
  const direct: SurfaceMap<InkPackTypes>['react']['env'] = {
    context: {},
    scope: handWritten,
  };
  const directDispatcher: SurfaceMap<InkPackTypes>['text']['env'] = {
    scope: dispatcher,
  };
  expect([
    direct,
    directDispatcher,
    handWritten.testAugmentation,
  ]).toBeDefined();
  return [dispatcher, handWritten, bound];
};

const catalog = (type: string) => ({
  type,
  purpose: type,
  useWhen: [],
  avoidWhen: [],
  example: { type },
});

// Prints what its env carried, so a test reads what reached the child.
const probe = definePrimitive<ProbeNode, InkPackTypes>({
  type: 'probe',
  catalog: catalog('probe'),
  examples: [],
  schema: z.object({ type: z.literal('probe'), body: z.string() }),
  renderers: {
    react: (node, { context, theme }) =>
      JSON.stringify({
        body: node.body,
        enhancements: [...(context.enhancements ?? [])],
        anchors: context.anchors ?? null,
        ink: theme?.ink ?? null,
      }),
    text: (node) => node.body,
    markdown: (node, { baseUrl }) =>
      md.paragraph(`${node.body} ${baseUrl ?? 'no base'}`),
    slack: (node, { baseUrl }) => ({
      type: 'section',
      text: { type: 'mrkdwn', text: `${node.body} ${baseUrl ?? 'no base'}` },
    }),
  },
});

const box = definePrimitive<BoxNode, InkPackTypes>({
  type: 'box',
  catalog: catalog('box'),
  examples: [],
  schema: z.object({
    type: z.literal('box'),
    items: z.array(z.looseObject({ type: z.string() })),
    reset: z.boolean().optional(),
  }),
  renderers: {
    react: ({ items, reset }, { scope }) =>
      items.map((item) =>
        reset
          ? scope.render!(item, { context: { anchors: false } })
          : scope.render!(item)
      ),
    text: ({ items }, { scope }) =>
      items.map((item) => scope.render!(item)).join('|'),
    markdown: ({ items }, { scope }) =>
      items.map((item) => scope.render!(item)),
    slack: ({ items }, { scope }) =>
      items.flatMap((item) => scope.render!(item)),
  },
});

const still: SurfaceDefinition<'still'> = {
  name: 'still',
  renderer: 'react',
  visibleAs: 'snapshot',
};
const plain: SurfaceDefinition<'plain'> = { name: 'plain', renderer: 'text' };

const dispatcher = createPrimitiveDispatcher<ProbeNode | BoxNode, InkPackTypes>(
  [probe, box],
  {
    isSlackAssetType: (type) => type === 'probe',
    surfaces: [still, plain],
  }
);

const leaf = (body: string, surfaces?: AnySurfaceName[]): ProbeNode => ({
  type: 'probe',
  body,
  ...(surfaces ? { surfaces } : {}),
});
const nested = (...items: PrimitiveNode[]): BoxNode => {
  const inner: BoxNode = { type: 'box', items };
  return { type: 'box', items: [inner] };
};
const context = { enhancements: new Set(['tableSort']), anchors: true };
const drawn = (body: string, anchors: boolean | null, ink: string | null) =>
  JSON.stringify({
    body,
    enhancements: anchors === false ? [] : ['tableSort'],
    anchors,
    ink,
  });

describe('RenderScope.render', () => {
  it('types its overrides and output by surface', () => {
    expect(assertOutputs).toEqual(expect.any(Function));
    expect(assertUnboundFits).toEqual(expect.any(Function));
  });

  it("passes the parent's context to react children", () => {
    expect(dispatcher.renderReact(nested(leaf('a')), context)).toEqual([
      [drawn('a', true, null)],
    ]);
  });

  it('replaces the context with an override', () => {
    expect(
      dispatcher.renderReact(
        { type: 'box', items: [leaf('a')], reset: true },
        context
      )
    ).toEqual([drawn('a', false, null)]);
  });

  it("passes the parent's context and palette to snapshot children, keeping snapshot visibility", () => {
    expect(
      dispatcher.renderSnapshot(
        nested(leaf('a'), leaf('live', ['react']), leaf('image', ['snapshot'])),
        context,
        { ink: '#000' },
        'k'
      )
    ).toEqual([
      [drawn('a', true, '#000'), undefined, drawn('image', true, '#000')],
    ]);
  });

  it("passes the parent's collector to slack children", () => {
    const collector = createSlackAssetCollector();
    expect(dispatcher.renderSlack(nested(leaf('a')), collector)).toEqual([
      { type: 'image', alt_text: 'a', slack_file: { ref: 'asset-0' } },
    ]);
    expect(collector.requests).toHaveLength(1);
  });

  it("passes the parent's baseUrl to slack and markdown children", () => {
    const baseUrl = 'https://example.com/';
    expect(
      dispatcher.renderSlack(nested(leaf('a')), undefined, { baseUrl })
    ).toEqual([
      { type: 'section', text: { type: 'mrkdwn', text: `a ${baseUrl}` } },
    ]);
    expect(dispatcher.renderMarkdown(nested(leaf('a')), { baseUrl })).toBe(
      serializeMarkdown([md.paragraph(`a ${baseUrl}`)])
    );
  });

  it("returns '' for a text child hidden from text", () => {
    expect(dispatcher.renderText(nested(leaf('a'), leaf('b', ['react'])))).toBe(
      'a|'
    );
  });

  it('stays on a registered surface that reuses react, with its extras', () => {
    expect(
      dispatcher.renderOn(
        'still',
        nested(leaf('a'), leaf('live', ['react']), leaf('image', ['snapshot'])),
        { context, theme: { ink: '#000' } }
      )
    ).toEqual(
      dispatcher.renderSnapshot(
        nested(leaf('a'), leaf('live', ['react']), leaf('image', ['snapshot'])),
        context,
        { ink: '#000' },
        'k'
      )
    );
  });

  it("returns a registered surface's own output unnormalized", () => {
    const blocks: SurfaceDefinition<'blocks'> = {
      name: 'blocks',
      renderer: 'slack',
      renderers: {
        box: (node, { scope }) =>
          (node as BoxNode).items.map((item) => scope.render!(item)),
        probe: (node) => ({ single: (node as ProbeNode).body }),
      },
    };
    const own = createPrimitiveDispatcher<ProbeNode | BoxNode, InkPackTypes>(
      [probe, box],
      { surfaces: [blocks] }
    );
    expect(
      own.renderOn('blocks', { type: 'box', items: [leaf('a')] }, {})
    ).toEqual([{ single: 'a' }]);
  });

  it("stays on a registered surface that reuses text, returning '' for a hidden child", () => {
    expect(
      dispatcher.renderOn(
        'plain',
        nested(leaf('a', ['text']), leaf('b', ['plain'])),
        {}
      )
    ).toBe('|b');
  });
});
