/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createElement,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  type AnyPrimitiveDefinition,
  definePrimitive,
  definePrimitivePack,
  type Frame,
  type PrimitiveNodeOf,
  type PrimitivePack,
  unresolvedBodyNodeSchema,
} from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import type { SlackBlock } from '@elastic/isomer-sdk/slack';
import { z } from 'zod';

import { createIsomerRuntime } from './index';

export const noteSchema = z.object({ text: z.string().min(1) });

export type NoteNode = PrimitiveNodeOf<'note', typeof noteSchema>;

/** {@link notePrimitive}'s catalog entry, for a test that redefines `note`. */
export const noteCatalog = {
  purpose: 'Render a compact note.',
  useWhen: ['A runtime needs a minimal text node.'],
  avoidWhen: ['The official primitive pack is available.'],
};

export const notePrimitive = definePrimitive({
  type: 'note',
  catalog: noteCatalog,
  examples: [{ text: 'Hello' }],
  schema: noteSchema,
  renderers: {
    react: (node) => createElement('span', null, node.text),
    text: (node) => node.text,
    markdown: (node) => md.paragraph(node.text),
    slack: (node): SlackBlock => ({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: node.text,
      },
    }),
  },
});

export const view = (text: string) => ({
  type: 'view' as const,
  body: [{ type: 'note' as const, text }],
});

// Loosely typed on purpose: the point of this fixture is holding *another*
// pack's node, which this package cannot name.
const wrapSchema = z.object({
  items: z.array(z.looseObject({ type: z.string() })),
});

export type WrapNode = PrimitiveNodeOf<'wrap', typeof wrapSchema>;

/** A container, so tests can nest one pack's node inside another's. */
export const wrapPrimitive = definePrimitive({
  type: 'wrap',
  catalog: {
    purpose: 'Group child nodes.',
    useWhen: ['A runtime needs a container for tree-walk fixtures.'],
    avoidWhen: ['The official primitive pack is available.'],
  },
  examples: [{ items: [] }],
  schema: wrapSchema,
  children: (node) =>
    node.items.map((item, index) => ({
      node: item,
      path: `items[${index}]`,
    })),
  renderers: {
    react: (node, { context, scope }) =>
      createElement(
        'div',
        null,
        node.items.map((item, index) =>
          createElement(
            Fragment,
            { key: index },
            scope.renderReact(item, context)
          )
        )
      ),
    text: (node, { scope }) =>
      node.items.map((item) => scope.renderText(item)).join(','),
    markdown: (node) => md.paragraph(`wrap(${node.items.length})`),
  },
});

const holderSchema = z.object({ child: unresolvedBodyNodeSchema });

export type HolderNode = PrimitiveNodeOf<'holder', typeof holderSchema>;

/** A `schemaFor` container, so authoring projection can name the composed member. */
export const holderPrimitive = definePrimitive({
  type: 'holder',
  catalog: {
    purpose: 'Nest a child node.',
    useWhen: ['A runtime needs a recursive container for schema fixtures.'],
    avoidWhen: ['The official primitive pack is available.'],
    example: { child: { type: 'note', text: 'Hello' } },
  },
  examples: [],
  schema: holderSchema,
  schemaFor: (bodyNodeSchema) => z.object({ child: bodyNodeSchema }),
  children: (node) => [{ node: node.child, path: 'child' }],
  renderers: {
    react: () => createElement('div'),
    text: () => 'holder',
    markdown: () => md.paragraph('holder'),
  },
});

const boldSchema = z.object({ text: z.string().min(1) });

export type BoldNode = PrimitiveNodeOf<'bold', typeof boldSchema>;

/** {@link boldPrimitive}'s catalog entry, for a test that redefines `bold`. */
export const boldCatalog = {
  purpose: 'Render bold text.',
  useWhen: ['A runtime needs a second minimal text node for fixtures.'],
  avoidWhen: ['The official primitive pack is available.'],
};

export const boldPrimitive = definePrimitive({
  type: 'bold',
  catalog: boldCatalog,
  examples: [{ text: 'Hello' }],
  schema: boldSchema,
  renderers: {
    react: (node) => createElement('strong', null, node.text),
    text: (node) => node.text,
    markdown: (node) => md.paragraph(node.text),
  },
});

const plainSchema = z.object({ text: z.string().min(1) });

export type PlainNode = PrimitiveNodeOf<'plain', typeof plainSchema>;

/** {@link plainPrimitive}'s catalog entry, for a test that redefines `plain`. */
export const plainCatalog = {
  purpose: 'Render text on the non-image surfaces only.',
  useWhen: ['A pack does not target SVG or PNG output.'],
  avoidWhen: ['The view must be rasterizable.'],
};

// A primitive from a pack that does not target images: no `snapshot` renderer.
export const plainPrimitive = definePrimitive({
  type: 'plain',
  catalog: plainCatalog,
  examples: [{ text: 'Hello' }],
  schema: plainSchema,
  renderers: {
    react: (node) => createElement('span', null, node.text),
    text: (node) => node.text,
    markdown: (node) => md.paragraph(node.text),
  },
});

// Stands in for a host's frame: records the viewport it was handed so the
// tests can assert what the surface resolved.
export const testFrame: Frame<string> = {
  defaultWidth: 600,
  theme: { light: 'light-theme', dark: 'dark-theme' },
  // 40 per node plus whatever the primitive's own metrics report (`note` has
  // none, so it contributes 0).
  estimateHeight: (spec, dispatcher) =>
    spec.body.reduce(
      (sum, node) => sum + dispatcher.estimateSnapshotHeight(node) + 40,
      0
    ),
  wrap: (_spec, body, viewport) =>
    createElement(
      'svg',
      {
        width: viewport.width,
        height: viewport.height,
        theme: viewport.theme,
      },
      body
    ),
};

/** The frame's root, inside the `.isomer` scope the surface wraps every page in. */
export const frameOf = <TProps>(element: ReactNode): ReactElement<TProps> =>
  (element as ReactElement<{ children: ReactElement<TProps> }>).props.children;

/** A pack declaring no optional surfaces and requiring nothing of a runtime's theme. */
export const packOf = (
  ...primitives: readonly AnyPrimitiveDefinition[]
): PrimitivePack<unknown> =>
  definePrimitivePack({
    id: 'test',
    surfaces: [],
    primitives,
  });

/** A pack whose primitives all draw on the snapshot surface, needing the `string` palette {@link testFrame} supplies. */
export const snapshotPackOf = (
  ...primitives: readonly AnyPrimitiveDefinition[]
): PrimitivePack<string> =>
  definePrimitivePack<string>({
    id: 'test.drawing',
    primitives,
  });

/** Stands in for the slide frame: a fixed frame that never measures a node. */
export const fixedFrame: Frame<string> = {
  ...testFrame,
  estimateHeight: () => 1080,
};

/**
 * A runtime that draws, since only a frame gives it a `snapshot` surface.
 *
 * Return type inferred rather than written as
 * `ReturnType<typeof createIsomerRuntime>`: that instantiates the type
 * parameters at their constraints, so `TTheme` lands on `unknown` — "supply
 * nothing" — which no frame-bearing runtime satisfies.
 */
export const drawingRuntime = (
  ...primitives: readonly AnyPrimitiveDefinition[]
) =>
  createIsomerRuntime({
    packs: [snapshotPackOf(...primitives)],
    frames: { card: testFrame },
  });

export const primitiveNamed = (type: string) =>
  definePrimitive({
    type,
    catalog: { purpose: 'Order fixture.', useWhen: [], avoidWhen: [] },
    examples: [{ text: type }],
    schema: z.object({ text: z.string() }),
    renderers: {
      react: () => null,
      text: () => type,
      markdown: () => md.paragraph(type),
    },
  });
