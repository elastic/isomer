/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  definePrimitive,
  definePrimitivePack,
  type PackTypes,
  type PrimitiveNode,
  type RenderScope,
  unresolvedBodyNodeSchema,
} from '@elastic/isomer-sdk';
import { warningsForSurface } from '@elastic/isomer-sdk/assembly';
import { md } from '@elastic/isomer-sdk/markdown';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { htmlSurface } from '../surfaces';

import {
  createCoreIsomerRuntime,
  defineRuntimeSurface,
  type RuntimeRendererOverrides,
  type RuntimeSurfaceDefinition,
} from './index';

// What a package defining a surface ships with it.
declare module '@elastic/isomer-sdk' {
  interface SurfaceExtensions<T extends PackTypes> {
    terminal: {
      env: { scope: RenderScope<T>; columns: number };
      output: string;
    };
  }
}

interface LineNode extends PrimitiveNode {
  type: 'line';
  text: string;
  surfaces?: string[];
}

interface BoxNode extends PrimitiveNode {
  type: 'box';
  items: PrimitiveNode[];
  surfaces?: string[];
}

interface QuoteNode extends PrimitiveNode {
  type: 'quote';
  text: string;
  surfaces?: string[];
}

const catalog = (type: string, example: object) => ({
  type,
  purpose: type,
  useWhen: [],
  avoidWhen: [],
  example,
});

const line = definePrimitive<LineNode>({
  type: 'line',
  catalog: catalog('line', { type: 'line', text: 'Hi' }),
  examples: [{ type: 'line', text: 'Hi' }],
  schema: z.object({ type: z.literal('line'), text: z.string() }),
  sanitize: (node) =>
    node.text === 'drop'
      ? null
      : node.text === 'unsafe'
        ? { ...node, text: 'safe' }
        : node,
  renderers: {
    react: (node) => node.text,
    text: (node) => node.text,
    markdown: (node) => md.paragraph(node.text),
    terminal: (node, { columns }) => node.text.slice(0, columns),
  },
});

const box = definePrimitive<BoxNode>({
  type: 'box',
  catalog: catalog('box', { type: 'box', items: [] }),
  examples: [{ type: 'box', items: [] }],
  schema: z.object({
    type: z.literal('box'),
    items: z.array(unresolvedBodyNodeSchema),
  }),
  schemaFor: (bodyNodeSchema) =>
    z.object({ type: z.literal('box'), items: z.array(bodyNodeSchema) }),
  children: (node) =>
    node.items.map((item, index) => ({ node: item, path: `items[${index}]` })),
  renderers: {
    react: (node, { context, scope }) =>
      node.items.map((item) => scope.renderReact(item, context)),
    text: (node, { scope }) =>
      node.items.map((item) => scope.renderText(item)).join('\n'),
    markdown: (node, { scope }) =>
      node.items.map((item) => scope.renderMarkdownContent(item)),
    terminal: (node, { scope, columns }) =>
      node.items
        .map((item) => scope.renderOn('terminal', item, { columns }) ?? '')
        .join('\n'),
  },
});

// No `terminal` renderer: the surface's fallback draws it.
const quote = definePrimitive<QuoteNode>({
  type: 'quote',
  catalog: catalog('quote', { type: 'quote', text: 'Hi' }),
  examples: [{ type: 'quote', text: 'Hi' }],
  schema: z.object({ type: z.literal('quote'), text: z.string() }),
  renderers: {
    react: (node) => node.text,
    text: (node) => node.text,
    markdown: (node) => md.blockquote(md.paragraph(node.text)),
  },
});

const pack = definePrimitivePack({
  id: 'terminal.fixture',
  surfaces: ['terminal'],
  primitives: [line, box, quote],
});

interface TerminalSurface {
  render(nodes: readonly PrimitiveNode[], columns: number): string;
}

const terminalSurface = defineRuntimeSurface({
  name: 'terminal',
  visibleAs: 'react',
  fallback: (node, { scope }) => `> ${scope.renderText(node)}`,
  create: ({ dispatcher }): TerminalSurface => ({
    render: (nodes, columns) =>
      nodes
        .map((node) => dispatcher.renderOn('terminal', node, { columns }) ?? '')
        .join('\n'),
  }),
});

const runtimeWith = <const S extends readonly RuntimeSurfaceDefinition[]>(
  surfaces: S
) => createCoreIsomerRuntime({ packs: [pack], surfaces });

const lineOf = (text: string, surfaces?: string[]): LineNode => ({
  type: 'line',
  text,
  ...(surfaces ? { surfaces } : {}),
});

describe('a surface registered from outside the SDK and runtime', () => {
  it('is typed on runtime.surfaces and draws with typed per-primitive renderers', () => {
    const runtime = createCoreIsomerRuntime({
      packs: [pack],
      surfaces: [terminalSurface],
    });
    expectTypeOf(runtime.surfaces.terminal).toEqualTypeOf<TerminalSurface>();
    expect(runtime.surfaces.terminal.render([lineOf('Hello')], 3)).toBe('Hel');
  });

  it('reaches nested children with visibility, sanitize, and fallback', () => {
    const runtime = runtimeWith([terminalSurface]);
    const body = {
      type: 'box',
      items: [
        lineOf('kept'),
        lineOf('as react', ['react']),
        lineOf('text only', ['text']),
        lineOf('drop'),
        lineOf('unsafe'),
        { type: 'quote', text: 'cited' },
      ],
    };
    expect(runtime.surfaces.terminal.render([body], 80)).toBe(
      ['kept', 'as react', '', '', 'safe', '> cited'].join('\n')
    );
  });

  it('leaves every built-in surface as it was', () => {
    const body = [lineOf('Hi'), { type: 'quote', text: 'cited' }];
    const composition = { type: 'view' as const, body };
    const plain = createCoreIsomerRuntime({ packs: [pack] });
    const registered = runtimeWith([terminalSurface]);
    expect(registered.surfaces.text.render(composition)).toEqual(
      plain.surfaces.text.render(composition)
    );
    expect(registered.surfaces.markdown.render(composition)).toEqual(
      plain.surfaces.markdown.render(composition)
    );
    expect(registered.validate(composition).warnings).toEqual(
      plain.validate(composition).warnings
    );
  });

  it('knows its name in validation, and warns about one it does not know', () => {
    const runtime = runtimeWith([terminalSurface]);
    const result = runtime.validate({
      type: 'view',
      body: [lineOf('Hi', ['terminal', 'termnal'])],
    });
    expect(result.valid).toBe(true);
    expect(warningsForSurface(result, 'terminal')).toEqual([
      {
        surface: 'terminal',
        path: 'body[0].surfaces',
        message:
          'unknown surface "termnal" on body[0]; this runtime renders: react, snapshot, text, markdown, slack, terminal',
      },
    ]);
    expect(
      warningsForSurface(
        runtime.validate({
          type: 'view',
          body: [lineOf('Hi', ['text'])],
        }),
        'terminal'
      )
    ).toEqual([
      {
        surface: 'terminal',
        message: 'composition renders no nodes on surface "terminal"',
      },
    ]);
  });

  it('validates a composition naming it on a runtime that does not register it', () => {
    const result = createCoreIsomerRuntime({ packs: [pack] }).validate({
      type: 'view',
      body: [lineOf('Hi', ['terminal'])],
    });
    expect(result.valid).toBe(true);
    expect(warningsForSurface(result, 'react')).toContainEqual(
      expect.objectContaining({ path: 'body[0].surfaces' })
    );
  });

  it('reports native and fallback support, and no node surface for html', () => {
    const capabilities = runtimeWith([
      terminalSurface,
      htmlSurface,
    ]).getCapabilities();
    expect(capabilities.surfaces).toEqual([
      'react',
      'text',
      'markdown',
      'slack',
      'terminal',
      'html',
    ]);
    expect(capabilities.support.line?.terminal).toBe('native');
    expect(capabilities.support.quote?.terminal).toBe('fallback');
    expect(
      runtimeWith([{ name: 'bare', create: () => ({}) }]).getCapabilities()
        .support.quote
    ).not.toHaveProperty('bare');
    expect(
      warningsForSurface(
        runtimeWith([htmlSurface]).validate({
          type: 'view',
          body: [lineOf('Hi', ['html'])],
        }),
        'react'
      ).map(({ message }) => message)
    ).toContain(
      'unknown surface "html" on body[0]; this runtime renders: react, snapshot, text, markdown, slack'
    );
  });

  it('lists its name where the authoring schema lists surface names', () => {
    const filter = definePrimitive<PrimitiveNode & { shown: string[] }>({
      type: 'filter',
      catalog: catalog('filter', { type: 'filter', shown: ['react'] }),
      examples: [],
      schema: z.object({
        type: z.literal('filter'),
        // The allowlist `definePrimitive` adds to every node.
        shown: line.schema.shape.surfaces,
      }),
      renderers: { react: () => null, text: () => '', markdown: () => [] },
    });
    const schemaOf = (surfaces: readonly RuntimeSurfaceDefinition[]) =>
      JSON.stringify(
        createCoreIsomerRuntime({
          packs: [definePrimitivePack({ id: 'filter', primitives: [filter] })],
          surfaces,
        }).getAuthoringContext().schema
      );
    expect(schemaOf([terminalSurface])).toContain(
      '"enum":["react","snapshot","text","markdown","slack","terminal"]'
    );
    expect(schemaOf([htmlSurface])).toContain(
      '"enum":["react","snapshot","text","markdown","slack"]'
    );
  });

  it('takes a renderer override for its name', () => {
    const notARenderer: RuntimeRendererOverrides = {
      // @ts-expect-error an override for a surface no augmentation types is still a renderer
      quote: { watch: 42 },
    };
    void notARenderer;
    const runtime = createCoreIsomerRuntime({
      packs: [pack],
      surfaces: [terminalSurface],
      rendererOverrides: {
        quote: { terminal: (node) => `override:${node.type}` },
      },
    });
    expect(
      runtime.surfaces.terminal.render(
        [{ type: 'quote', text: 'x' } as QuoteNode],
        80
      )
    ).toBe('override:quote');
    expect(() =>
      createCoreIsomerRuntime({
        packs: [pack],
        rendererOverrides: { quote: { terminal: () => '' } },
      })
    ).toThrow(expect.objectContaining({ code: 'UNKNOWN_SURFACE' }));
  });

  it('refuses a name a built-in surface or another registration holds', () => {
    expect(() =>
      runtimeWith([terminalSurface, { ...terminalSurface }])
    ).toThrow(expect.objectContaining({ code: 'DUPLICATE_SURFACE' }));
    expect(() => runtimeWith([{ name: 'text', create: () => ({}) }])).toThrow(
      expect.objectContaining({ code: 'DUPLICATE_SURFACE' })
    );
  });
});
