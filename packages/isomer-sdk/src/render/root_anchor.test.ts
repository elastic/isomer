/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment jsdom

import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createChildNodeWalker } from '../composition/body_node_base';
import type { Composition } from '../composition/composition';
import {
  definePrimitive,
  type PrimitiveNode,
} from '../define/primitive_module';
import type { SurfaceDefinition } from '../define/surface_definition';
import {
  primitiveConformanceCases,
  type PrimitiveConformanceHarness,
} from '../testing/conformance';
import type { CheckedComposition } from '../validate/validation';

import {
  findNodeElementPairs,
  NODE_ANCHOR_ATTRIBUTE,
  nodeAnchor,
  withNodeAnchors,
  withoutAnchors,
} from './anchors';
import { renderHTMLWithDispatcher } from './html/envelope';
import { md } from './markdown/builder';
import { createPrimitiveDispatcher } from './primitive_dispatch';

interface LeafNode extends PrimitiveNode {
  type: 'leaf';
  text: string;
}

interface BoxNode extends PrimitiveNode {
  type: 'box';
  items: (LeafNode | BoxNode)[];
}

const catalog = <TNode extends PrimitiveNode>(example: TNode) => ({
  type: example.type,
  purpose: example.type,
  useWhen: [],
  avoidWhen: [],
  example,
});

const leafExample: LeafNode = { type: 'leaf', text: 'a' };

/** A leaf whose `react` renderer returns what `draw` makes of it, and calls no `nodeAnchor`. */
const leafDrawnBy = (draw: (node: LeafNode, context: unknown) => ReactNode) =>
  definePrimitive<LeafNode>({
    type: 'leaf',
    catalog: catalog(leafExample),
    examples: [leafExample],
    schema: z.object({ type: z.literal('leaf'), text: z.string() }),
    renderers: {
      react: (node, { context }) => draw(node, context),
      text: (node) => node.text,
      markdown: (node) => md.paragraph(node.text),
    },
  });

const leaf = leafDrawnBy((node) => createElement('p', null, node.text));

const box = definePrimitive<BoxNode>({
  type: 'box',
  catalog: catalog<BoxNode>({ type: 'box', items: [] }),
  examples: [{ type: 'box', items: [] }],
  schema: z.object({ type: z.literal('box'), items: z.array(z.unknown()) }),
  children: (node) =>
    node.items.map((item, index) => ({ node: item, path: `items[${index}]` })),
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
    text: () => 'box',
    markdown: () => md.paragraph('box'),
  },
});

const walk = createChildNodeWalker([leaf, box]);

const body: (LeafNode | BoxNode)[] = [
  { type: 'box', items: [{ type: 'leaf', text: 'one' }] },
  {
    type: 'box',
    items: [
      { type: 'box', items: [{ type: 'leaf', text: 'two' }] },
      { type: 'leaf', text: 'three' },
    ],
  },
];

const drawWith = (
  leafDefinition: typeof leaf,
  context: unknown,
  nodes: readonly (LeafNode | BoxNode)[] = body
): string => {
  const dispatcher = createPrimitiveDispatcher<LeafNode | BoxNode>([
    leafDefinition,
    box,
  ]);
  return renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      nodes.map((node, index) =>
        createElement(
          Fragment,
          { key: index },
          dispatcher.renderReact(node, context as never)
        )
      )
    )
  );
};

const anchorsIn = (html: string): string[] => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return Array.from(
    root.querySelectorAll(`[${NODE_ANCHOR_ATTRIBUTE}]`),
    (element) =>
      `${element.tagName.toLowerCase()}:${element.getAttribute(NODE_ANCHOR_ATTRIBUTE)}`
  );
};

describe('the dispatcher anchors a react renderer’s host-element root', () => {
  it('anchors each node whose renderer spreads no nodeAnchor, and pairs them', () => {
    const root = document.createElement('div');
    root.innerHTML = drawWith(leaf, withNodeAnchors({}));
    const pairs = findNodeElementPairs(root, body, walk);
    expect(
      pairs.map(({ node, element }) => [
        (node as PrimitiveNode).type,
        element?.tagName.toLowerCase(),
        element?.textContent,
      ])
    ).toEqual([
      ['box', 'div', 'one'],
      ['leaf', 'p', 'one'],
      ['box', 'div', 'twothree'],
      ['box', 'div', 'two'],
      ['leaf', 'p', 'two'],
      ['leaf', 'p', 'three'],
    ]);
  });

  it('anchors nothing when anchors are off, or under withoutAnchors', () => {
    expect(drawWith(leaf, {})).not.toContain(NODE_ANCHOR_ATTRIBUTE);
    expect(drawWith(leaf, withoutAnchors(withNodeAnchors({})))).not.toContain(
      NODE_ANCHOR_ATTRIBUTE
    );
  });

  it('leaves a root that spreads nodeAnchor itself as it is', () => {
    const spreads = leafDrawnBy((node, context) =>
      createElement(
        'section',
        nodeAnchor(context, node),
        createElement('span', null, node.text)
      )
    );
    expect(
      anchorsIn(drawWith(spreads, withNodeAnchors({}), [leafExample]))
    ).toEqual(['section:leaf']);
  });

  it('leaves a root that sets the anchor attribute to another value as it is', () => {
    const other = leafDrawnBy((node) =>
      createElement('p', { [NODE_ANCHOR_ATTRIBUTE]: 'other' }, node.text)
    );
    expect(
      anchorsIn(drawWith(other, withNodeAnchors({}), [leafExample]))
    ).toEqual(['p:other']);
  });

  it('leaves a component element, a fragment, an array, and a string alone', () => {
    const Leaf = ({ text }: { text: string }) => createElement('p', null, text);
    const returns: [string, (node: LeafNode) => ReactNode][] = [
      ['component', (node) => createElement(Leaf, { text: node.text })],
      [
        'fragment',
        (node) =>
          createElement(Fragment, null, createElement('p', null, node.text)),
      ],
      ['array', (node) => [createElement('p', { key: 0 }, node.text)]],
      ['string', (node) => node.text],
    ];
    for (const [name, draw] of returns) {
      expect(
        anchorsIn(
          drawWith(leafDrawnBy(draw), withNodeAnchors({}), [leafExample])
        ),
        name
      ).toEqual([]);
    }
  });

  it('anchors on snapshot and on a registered surface that reuses react', () => {
    const still: SurfaceDefinition<'still'> = {
      name: 'still',
      renderer: 'react',
      visibleAs: 'snapshot',
    };
    const dispatcher = createPrimitiveDispatcher<LeafNode | BoxNode>(
      [leaf, box],
      { surfaces: [still] }
    );
    const context = withNodeAnchors({});
    const snapshot = dispatcher.renderSnapshot(
      leafExample,
      context,
      'light',
      'k'
    );
    const registered = dispatcher.renderOn('still', leafExample, { context });
    expect(anchorsIn(renderToStaticMarkup(snapshot))).toEqual(['p:leaf']);
    expect(anchorsIn(renderToStaticMarkup(registered as ReactNode))).toEqual([
      'p:leaf',
    ]);
  });
});

describe('conformance for renderers that spread no nodeAnchor', () => {
  const dispatcher = createPrimitiveDispatcher<LeafNode | BoxNode>([leaf, box]);
  // The cases read only these members.
  const harness = {
    anchorWalk: walk,
    wrapComposition: (node: PrimitiveNode) => ({
      type: 'view',
      body: [node],
    }),
    renderHTML: (composition: Composition, options?: { anchors?: boolean }) =>
      renderHTMLWithDispatcher(composition as Composition<LeafNode | BoxNode>, {
        dispatcher,
        validate: (checked) => ({
          valid: true,
          errors: [],
          warnings: [],
          composition: checked as CheckedComposition<LeafNode | BoxNode>,
        }),
        options: options?.anchors ? { anchors: true } : {},
      }),
  } as unknown as PrimitiveConformanceHarness;
  const example = {
    definition: box,
    type: 'box',
    exampleIndex: 0,
    node: body[1]!,
  };

  it.each([
    'renders a node anchor on every node when asked',
    'renders no node anchors unless asked',
  ])('%s', (name) => {
    const conformanceCase = primitiveConformanceCases.find(
      (candidate) => candidate.name === name
    )!;
    expect(() => conformanceCase.run(example, harness)).not.toThrow();
  });

  it('names nodeAnchor when a node renders no anchor', () => {
    const fragmented = leafDrawnBy((node) =>
      createElement(Fragment, null, node.text)
    );
    const fragmentedDispatcher = createPrimitiveDispatcher<LeafNode | BoxNode>([
      fragmented,
      box,
    ]);
    const anchorCase = primitiveConformanceCases.find(
      ({ name }) => name === 'renders a node anchor on every node when asked'
    )!;
    expect(() =>
      anchorCase.run(example, {
        ...harness,
        renderHTML: (composition: Composition) =>
          renderHTMLWithDispatcher(
            composition as Composition<LeafNode | BoxNode>,
            {
              dispatcher: fragmentedDispatcher,
              validate: (checked) => ({
                valid: true,
                errors: [],
                warnings: [],
                composition: checked as CheckedComposition<LeafNode | BoxNode>,
              }),
              options: { anchors: true },
            }
          ),
      })
    ).toThrow(/nodeAnchor\(context, node\)/);
  });
});
