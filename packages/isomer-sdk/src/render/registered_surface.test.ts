/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { MarkdownContent } from '../define/markdown_content';
import type {
  AnyPrimitiveDefinition,
  RenderScope,
} from '../define/primitive_module';
import type { SurfaceDefinition } from '../define/surface_definition';
import type {
  CaptionNode,
  ChartNode,
  FixtureNode,
  GroupNode,
  NoteNode,
  StackNode,
} from '../testing/sdk.fixtures';
import { fixtureDefinitions } from '../testing/sdk.fixtures';

import { md, serializeMarkdown } from './markdown/builder';
import { createPrimitiveDispatcher } from './primitive_dispatch';
import { markdownContentToEnvelopeBlocks } from './slack/markdown_content';

const note = (body: string, surfaces?: string[]): NoteNode => ({
  type: 'note',
  body,
  ...(surfaces ? { surfaces } : {}),
});
const caption = { type: 'caption', body: 'Aside' } satisfies CaptionNode;
const chart = { type: 'chart', label: 'Series' } satisfies ChartNode;
const stack = (items: FixtureNode[]): StackNode => ({ type: 'stack', items });
const group = (items: FixtureNode[]): GroupNode => ({ type: 'group', items });

const withRenderers = (
  extra: Record<string, Record<string, unknown>>,
  sanitize?: (node: NoteNode) => NoteNode | null
): AnyPrimitiveDefinition[] =>
  fixtureDefinitions.map((definition) => ({
    ...definition,
    renderers: { ...definition.renderers, ...extra[definition.type] },
    ...(sanitize && definition.type === 'note' ? { sanitize } : {}),
  }));

describe('the built-in surfaces as registered ones', () => {
  it('draws snapshot: reusing react, and keeping children on its own surface', () => {
    const still: SurfaceDefinition<'still'> = {
      name: 'still',
      renderer: 'react',
      visibleAs: 'snapshot',
    };
    const dispatcher = createPrimitiveDispatcher<FixtureNode>(
      fixtureDefinitions,
      { surfaces: [still] }
    );
    const body = stack([
      note('Shown'),
      note('Live only', ['react']),
      note('Image only', ['snapshot']),
    ]);
    const drawn = dispatcher.renderOn('still', body, { context: {} });
    expect(drawn).toEqual(['Shown', undefined, 'Image only']);
    expect(drawn).toEqual(
      dispatcher.renderOn('snapshot', body, { context: {} })
    );
  });

  it('draws slack: reusing slack, with a Markdown fallback that reaches children', () => {
    const chat: SurfaceDefinition<'chat'> = {
      name: 'chat',
      renderer: 'slack',
      visibleAs: 'slack',
      fallback: (node, { scope }) =>
        markdownContentToEnvelopeBlocks(scope.renderMarkdownContent(node)),
    };
    const dispatcher = createPrimitiveDispatcher<FixtureNode>(
      fixtureDefinitions,
      { surfaces: [chat] }
    );
    const body = group([note('Native'), caption, note('Live only', ['react'])]);
    const drawn = dispatcher.renderOn('chat', body, {});
    expect(drawn).toEqual(dispatcher.renderSlack(body));
    expect(dispatcher.renderOn('chat', caption, {})).toEqual(
      dispatcher.renderSlack(caption)
    );
  });
});

describe('a surface that reuses markdown', () => {
  it("keeps the render's baseUrl for a child a container renders through scope.renderOn", () => {
    const linked = (
      definition: AnyPrimitiveDefinition
    ): AnyPrimitiveDefinition =>
      definition.type === 'note'
        ? {
            ...definition,
            renderers: {
              ...definition.renderers,
              markdown: (node: NoteNode, { baseUrl }: { baseUrl?: string }) =>
                md.paragraph(`${node.body}@${baseUrl ?? 'none'}`),
            },
          }
        : definition.type === 'stack'
          ? {
              ...definition,
              renderers: {
                ...definition.renderers,
                markdown: (
                  node: StackNode,
                  { scope }: { scope: RenderScope }
                ) =>
                  node.items.map(
                    (item) => scope.renderOn('markdown', item, {}) ?? []
                  ),
              },
            }
          : definition;
    const dispatcher = createPrimitiveDispatcher<FixtureNode>(
      fixtureDefinitions.map(linked),
      { surfaces: [{ name: 'digest', renderer: 'markdown' }] }
    );
    const drawn = dispatcher.renderOn('digest', stack([note('Hi')]), {
      baseUrl: 'https://example.com',
    });
    expect(
      serializeMarkdown(drawn as MarkdownContent).replaceAll('\\', '')
    ).toBe('Hi@https://example.com');
  });
});

describe('a registered surface', () => {
  const terminal: SurfaceDefinition<'terminal'> = {
    name: 'terminal',
    visibleAs: 'react',
    renderers: {
      caption: (node) => `table:${(node as CaptionNode).body}`,
      stack: (node, { scope }) =>
        (node as StackNode).items
          .map(
            (item) =>
              (scope.renderOn('terminal', item, {}) as string | undefined) ??
              '-'
          )
          .join('|'),
    },
    renderer: 'text',
    fallback: (node) => `fallback:${node.type}`,
  };

  const dispatcher = createPrimitiveDispatcher<FixtureNode>(
    withRenderers(
      { note: { terminal: (node: NoteNode) => `own:${node.body}` } },
      (node) =>
        node.body === 'drop'
          ? null
          : node.body === 'unsafe'
            ? { ...node, body: 'safe' }
            : node
    ),
    { surfaces: [terminal] }
  );

  it("prefers the primitive's own renderer, then the table, then the reused one", () => {
    expect(dispatcher.renderOn('terminal', note('Hi'), {})).toBe('own:Hi');
    expect(dispatcher.renderOn('terminal', caption, {})).toBe('table:Aside');
    expect(dispatcher.renderOn('terminal', chart, {})).toBe('Series');
  });

  it('falls back when nothing draws the node', () => {
    const bare = createPrimitiveDispatcher<FixtureNode>(fixtureDefinitions, {
      surfaces: [{ name: 'bare', fallback: (node) => `fallback:${node.type}` }],
    });
    expect(bare.renderOn('bare', chart, {})).toBe('fallback:chart');
    expect(
      createPrimitiveDispatcher<FixtureNode>(fixtureDefinitions, {
        surfaces: [{ name: 'bare' }],
      }).renderOn('bare', chart, {})
    ).toBeUndefined();
  });

  it.each([
    ['hidden by its allowlist', note('Hi', ['text']), undefined, '-'],
    ['visible as react', note('Hi', ['react']), 'own:Hi', 'own:Hi'],
    ['visible by its own name', note('Hi', ['terminal']), 'own:Hi', 'own:Hi'],
    ['dropped by sanitize', note('drop'), undefined, '-'],
    ['rewritten by sanitize', note('unsafe'), 'own:safe', 'own:safe'],
  ])(
    'applies the same rules at the root and to a child: %s',
    (_, node, root, child) => {
      expect(dispatcher.renderOn('terminal', node, {})).toBe(root);
      expect(dispatcher.renderOn('terminal', stack([node, caption]), {})).toBe(
        `${child}|table:Aside`
      );
    }
  );

  it('reads no inherited renderer for a name such as toString', () => {
    const named = createPrimitiveDispatcher<FixtureNode>(fixtureDefinitions, {
      surfaces: [{ name: 'toString' }],
    });
    expect(named.renderOn('toString', chart, {})).toBeUndefined();
  });

  it.each([
    [
      { name: 'slack' },
      'DUPLICATE_SURFACE',
      'surface "slack" is registered more than once',
    ],
    [{ name: '1st' }, 'INVALID_SURFACE_NAME', 'surface name "1st" must be'],
    [
      { name: 'native' },
      'INVALID_SURFACE_NAME',
      'surface name "native" must be',
    ],
    [
      { name: 'terminal', renderers: { missing: () => '' } },
      'UNKNOWN_PRIMITIVE_TYPE',
      'surface "terminal" has a renderer for unregistered primitive type "missing"',
    ],
  ])('refuses %o', (surface, code, message) => {
    expect(() =>
      createPrimitiveDispatcher(fixtureDefinitions, {
        label: 'probe',
        surfaces: [surface as SurfaceDefinition],
      })
    ).toThrow(`probe: ${message}`);
    expect(() =>
      createPrimitiveDispatcher(fixtureDefinitions, {
        surfaces: [surface as SurfaceDefinition],
      })
    ).toThrow(expect.objectContaining({ code }));
  });

  it('refuses one name registered twice', () => {
    expect(() =>
      createPrimitiveDispatcher(fixtureDefinitions, {
        surfaces: [{ name: 'terminal' }, { name: 'terminal' }],
      })
    ).toThrow(expect.objectContaining({ code: 'DUPLICATE_SURFACE' }));
  });
});
