/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import type { MarkdownContent } from '../define/markdown_content';
import {
  type AnyPrimitiveDefinition,
  definePrimitiveFor,
  type PrimitiveNode,
  type PrimitiveRenderContext,
  type RenderScope,
} from '../define/primitive_module';
import type { SurfaceDefinition } from '../define/surface_definition';
import type { InkPackTypes } from '../testing/sdk.fixtures';

import { md } from './markdown/builder';
import { createPrimitiveDispatcher } from './primitive_dispatch';
import type { SlackBlock } from './slack/blocks';

interface LeafNode extends PrimitiveNode {
  type: 'leaf';
  label: string;
}

interface ListNode extends PrimitiveNode {
  type: 'list';
  items: PrimitiveNode[];
}

const definePrimitive = definePrimitiveFor<InkPackTypes>();
const catalog = (type: string) => ({
  type,
  purpose: type,
  useWhen: [],
  avoidWhen: [],
  example: { type },
});

/** What each leaf was given, in render order. */
const seen: Record<string, unknown>[] = [];

const leaf = definePrimitive<LeafNode>({
  type: 'leaf',
  catalog: catalog('leaf'),
  examples: [],
  schema: z.object({ type: z.literal('leaf'), label: z.string() }),
  renderers: {
    react: ({ label }, { context, theme }) => {
      seen.push({ context, theme });
      return createElement('span', { 'data-ink': theme?.ink }, label);
    },
    text: ({ label }) => label,
    markdown: ({ label }, { baseUrl }) =>
      md.paragraph(`${label}@${baseUrl ?? 'none'}`),
    slack: ({ label }, { collector }) => {
      seen.push({ collector });
      return { type: 'section', text: { type: 'mrkdwn', text: label } };
    },
  },
});

// A container written with `scope.render` alone: it forwards nothing by hand.
const list = definePrimitive<ListNode>({
  type: 'list',
  catalog: catalog('list'),
  examples: [],
  schema: z.object({
    type: z.literal('list'),
    items: z.array(z.looseObject({ type: z.string() })),
  }),
  renderers: {
    react: ({ items }, { scope }) =>
      createElement(
        'div',
        null,
        items.map((item, index) =>
          createElement(Fragment, { key: index }, scope.render(item))
        )
      ),
    text: ({ items }, { scope }) =>
      items.map((item) => scope.render(item)).join('\n'),
    markdown: ({ items }, { scope }) =>
      items.flatMap((item) => scope.render(item)),
    slack: ({ items }, { scope }) =>
      items.flatMap((item) => scope.render(item)),
  },
});

const definitions = [list, leaf] as readonly AnyPrimitiveDefinition[];
const dispatcher = createPrimitiveDispatcher<LeafNode | ListNode, InkPackTypes>(
  definitions
);
const leafOf = (label: string, surfaces?: string[]): LeafNode => ({
  type: 'leaf',
  label,
  ...(surfaces ? { surfaces } : {}),
});
const body: ListNode = {
  type: 'list',
  items: [leafOf('a'), { type: 'list', items: [leafOf('b')] } as ListNode],
};

describe('scope.render', () => {
  it('passes the parent context to every descendant on react', () => {
    seen.length = 0;
    const context: PrimitiveRenderContext = {
      enhancements: new Set(['tableSort']),
      anchors: true,
    };
    renderToStaticMarkup(dispatcher.renderReact(body, context));
    expect(seen).toEqual([
      { context, theme: undefined },
      { context, theme: undefined },
    ]);
  });

  it('keeps the context and the frame palette on snapshot, and snapshot visibility', () => {
    seen.length = 0;
    const context = { anchors: true };
    const theme = { ink: 'dark' };
    const markup = renderToStaticMarkup(
      dispatcher.renderSnapshot(
        {
          type: 'list',
          items: [leafOf('shown'), leafOf('live only', ['react'])],
        },
        context,
        theme,
        'k'
      )
    );
    expect(seen).toEqual([{ context, theme }]);
    expect(markup).toBe('<div><span data-ink="dark">shown</span></div>');
  });

  it('passes the collector to every descendant on slack', () => {
    seen.length = 0;
    const collector = { kind: 'collector' } as never;
    const blocks = dispatcher.renderSlack(body, collector);
    expect(seen).toEqual([{ collector }, { collector }]);
    expect(blocks).toHaveLength(2);
  });

  it('passes the baseUrl to every descendant on markdown', () => {
    const drawn = dispatcher.renderMarkdown(body, {
      baseUrl: 'https://example.com',
    });
    expect(drawn.replaceAll('\\', '')).toBe(
      'a@https://example.com\n\nb@https://example.com'
    );
  });

  it('renders text', () => {
    expect(dispatcher.renderText(body)).toBe('a\nb');
  });

  it('lets a container replace what a child is given', () => {
    seen.length = 0;
    const override = { anchors: false };
    const rewriting = definePrimitive<ListNode>({
      ...list,
      renderers: {
        ...list.renderers,
        react: ({ items }, { scope }) =>
          items.map((item) => scope.render(item, { context: override })),
      },
    });
    renderToStaticMarkup(
      createPrimitiveDispatcher<LeafNode | ListNode, InkPackTypes>([
        rewriting,
        leaf,
      ] as readonly AnyPrimitiveDefinition[]).renderReact(
        { type: 'list', items: [leafOf('a')] },
        { anchors: true }
      )
    );
    expect(seen).toEqual([{ context: override, theme: undefined }]);
  });

  it('stays on a registered surface that reuses a renderer', () => {
    const still: SurfaceDefinition<'still'> = {
      name: 'still',
      renderer: 'react',
      visibleAs: 'snapshot',
    };
    const registered = createPrimitiveDispatcher<
      LeafNode | ListNode,
      InkPackTypes
    >(definitions, { surfaces: [still] });
    const drawn = registered.renderOn(
      'still',
      {
        type: 'list',
        items: [leafOf('shown'), leafOf('live only', ['react'])],
      },
      { context: {} }
    );
    // `live only` is hidden from snapshot, which `still` is visible as.
    expect(renderToStaticMarkup(drawn as ReactNode)).toBe(
      '<div><span>shown</span></div>'
    );
  });

  it('is typed per surface', () => {
    type Scope<S extends 'react' | 'text' | 'markdown' | 'slack'> = RenderScope<
      InkPackTypes,
      PrimitiveNode,
      S
    >;
    expectTypeOf<
      ReturnType<Scope<'react'>['render']>
    >().toEqualTypeOf<ReactNode>();
    expectTypeOf<ReturnType<Scope<'text'>['render']>>().toEqualTypeOf<string>();
    expectTypeOf<
      ReturnType<Scope<'markdown'>['render']>
    >().toEqualTypeOf<MarkdownContent>();
    expectTypeOf<ReturnType<Scope<'slack'>['render']>>().toEqualTypeOf<
      readonly SlackBlock[]
    >();
  });
});
