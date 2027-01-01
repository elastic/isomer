/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { buildJsxShim } from '../author/jsx_shim';
import { createChildNodeWalker } from '../composition/body_node_base';
import { mapCompositionNodes } from '../composition/map_nodes';
import type { PrimitiveNode } from '../composition/node';
import { createCompositionValidator } from '../validate/validation';

import { childNode, isChildNodeSchema } from './child_node';
import { definePrimitive } from './primitive_module';

const renderers = {
  react: () => null,
  text: () => '',
  markdown: () => [],
};

const catalog = (type: string) => ({
  type,
  purpose: type,
  useWhen: [type],
  avoidWhen: [type],
  example: { type },
});

// A leaf from a second pack: the container names no type of its own.
const kpi = definePrimitive({
  type: 'kpi',
  schema: z.object({ type: z.literal('kpi'), value: z.string() }),
  catalog: catalog('kpi'),
  examples: [{ type: 'kpi' as const, value: '1' }],
  renderers,
});

const panelSchema = z.object({
  type: z.literal('panel'),
  title: z.string().optional(),
  header: childNode(),
  aside: childNode().optional(),
  items: z.array(childNode()),
  rows: z.array(z.object({ label: z.string(), node: childNode() })).optional(),
});

type PanelNode = z.infer<typeof panelSchema>;

const panel = definePrimitive({
  type: 'panel',
  schema: panelSchema,
  catalog: catalog('panel'),
  examples: [] as PanelNode[],
  renderers,
});

const definitions = [panel, kpi];

const recursiveItem: z.ZodObject = z.object({
  content: z.string(),
  get children() {
    return z.array(recursiveItem).optional();
  },
});

const recursiveSlot: z.ZodObject = z.object({
  node: childNode(),
  get children() {
    return z.array(recursiveSlot).optional();
  },
});

const node = (value: string) => ({ type: 'kpi', value });

const full = {
  type: 'panel',
  header: node('h'),
  aside: node('a'),
  items: [node('i0'), node('i1')],
  rows: [{ label: 'r', node: node('r0') }],
};

describe('childNode', () => {
  it('types a slot as a PrimitiveNode', () => {
    expectTypeOf<PanelNode['header']>().toEqualTypeOf<PrimitiveNode>();
    expectTypeOf<PanelNode['items']>().toEqualTypeOf<PrimitiveNode[]>();
  });

  it('survives a check and a description', () => {
    expect(isChildNodeSchema(childNode().describe('x'))).toBe(true);
    expect(isChildNodeSchema(childNode().refine(() => true))).toBe(true);
    expect(isChildNodeSchema(z.looseObject({ type: z.string() }))).toBe(false);
  });

  it('accepts any node standalone and rejects a value that is not one', () => {
    expect(panel.schema.safeParse(full).success).toBe(true);
    expect(
      panel.schema.safeParse({ ...full, header: { value: 'no type' } }).success
    ).toBe(false);
  });

  it('derives children in schema field order, through wrappers, arrays and nested objects', () => {
    const children = panel.children as (node: unknown) => unknown[];

    expect(children(full)).toEqual([
      { node: full.header, path: 'header' },
      { node: full.aside, path: 'aside' },
      { node: full.items[0], path: 'items[0]' },
      { node: full.items[1], path: 'items[1]' },
      { node: full.rows[0]!.node, path: 'rows[0].node' },
    ]);
    expect(children({ type: 'panel', header: node('h'), items: [] })).toEqual([
      { node: node('h'), path: 'header' },
    ]);
  });

  it('validates every slot against the composition union and reports nested paths', () => {
    const validate = createCompositionValidator(definitions);

    expect(validate({ type: 'view', body: [full] }).errors).toEqual([]);
    const { errors } = validate({
      type: 'view',
      body: [
        {
          type: 'panel',
          header: { type: 'kpi' },
          aside: { type: 'missing' },
          items: [node('ok'), { type: 'kpi', value: 1 }],
          rows: [{ label: 'r', node: { type: 'kpi' } }],
        } as unknown as PrimitiveNode,
      ],
    });

    expect(errors.map(({ path, nodeType }) => [path, nodeType])).toEqual([
      ['body[0].header.value', 'kpi'],
      ['body[0].aside.type', undefined],
      ['body[0].items[1].value', 'kpi'],
      ['body[0].rows[0].node.value', 'kpi'],
    ]);
  });

  it('adds the node fields to the derived schemaFor', () => {
    const validate = createCompositionValidator(definitions);

    expect(
      validate({
        type: 'view',
        body: [{ ...full, id: 'p', surfaces: ['text'] }],
      }).errors
    ).toEqual([]);
  });

  it('walks and maps through every slot', () => {
    const walk = createChildNodeWalker(definitions);
    const nested = { ...full, items: [{ ...full, items: [node('deep')] }] };

    expect(walk(nested).map(({ path }) => path)).toEqual([
      'header',
      'aside',
      'items[0]',
      'rows[0].node',
    ]);
    const mapped = mapCompositionNodes(
      { type: 'view', body: [nested as PrimitiveNode] },
      walk,
      (each) =>
        each.type === 'kpi'
          ? ({
              ...each,
              value: `${(each as unknown as { value: string }).value}!`,
            } as PrimitiveNode)
          : each
    );

    expect(mapped.body[0]).toEqual({
      ...full,
      header: node('h!'),
      aside: node('a!'),
      items: [
        {
          ...full,
          header: node('h!'),
          aside: node('a!'),
          items: [node('deep!')],
          rows: [{ label: 'r', node: node('r0!') }],
        },
      ],
      rows: [{ label: 'r', node: node('r0!') }],
    });
  });

  it('fills a lone array or single slot from JSX children', () => {
    const list = definePrimitive({
      type: 'list',
      schema: z.object({
        type: z.literal('list'),
        items: z.array(childNode()),
      }),
      catalog: catalog('list'),
      examples: [] as { type: 'list'; items: PrimitiveNode[] }[],
      renderers,
    });
    const box = definePrimitive({
      type: 'box',
      schema: z.object({
        type: z.literal('box'),
        body: childNode().optional(),
      }),
      catalog: catalog('box'),
      examples: [] as { type: 'box'; body?: PrimitiveNode }[],
      renderers,
    });
    const { Box, Composition, Kpi, List, toComposition } = buildJsxShim([
      list,
      box,
      kpi,
    ] as const);

    expect(
      toComposition(
        createElement(
          Composition,
          null,
          createElement(
            List,
            null,
            createElement(Kpi, { value: 'a' }),
            createElement(Kpi, { value: 'b' })
          ),
          createElement(Box, null, createElement(Kpi, { value: 'c' }))
        )
      ).body
    ).toEqual([
      { type: 'list', items: [node('a'), node('b')] },
      { type: 'box', body: node('c') },
    ]);
  });

  it('carries a check and a description on the slot into schemaFor', () => {
    const noPanels = definePrimitive({
      type: 'noPanels',
      schema: z.object({
        type: z.literal('noPanels'),
        items: z.array(
          childNode()
            .refine((child) => child.type !== 'panel', 'cannot hold a panel')
            .describe('Anything but a panel.')
        ),
      }),
      catalog: catalog('noPanels'),
      examples: [] as { type: 'noPanels'; items: PrimitiveNode[] }[],
      renderers,
    });
    const validate = createCompositionValidator([noPanels, panel, kpi]);
    const slot = noPanels.schemaFor!(z.lazy(() => z.never())).shape
      .items as z.ZodArray;

    expect((slot.element as z.ZodType).description).toBe(
      'Anything but a panel.'
    );
    expect(
      validate({
        type: 'view',
        body: [{ type: 'noPanels', items: [full, node('k')] } as PrimitiveNode],
      }).errors
    ).toEqual([
      {
        path: 'body[0].items[0]',
        message: 'cannot hold a panel',
        nodeType: 'panel',
      },
    ]);
  });

  it('keeps a description and checks on a rebuilt field', () => {
    const described = definePrimitive({
      type: 'described',
      schema: z.object({
        type: z.literal('described'),
        items: z.array(childNode()).min(1).describe('One or more nodes.'),
      }),
      catalog: catalog('described'),
      examples: [] as { type: 'described'; items: PrimitiveNode[] }[],
      renderers,
    });
    const validate = createCompositionValidator([described, kpi]);

    expect(
      (described.schemaFor!(z.lazy(() => z.never())).shape.items as z.ZodType)
        .description
    ).toBe('One or more nodes.');
    expect(
      validate({
        type: 'view',
        body: [{ type: 'described', items: [] } as PrimitiveNode],
      }).errors[0]?.path
    ).toBe('body[0].items');
  });

  it('keeps a children the definition declares and derives schemaFor', () => {
    const reversed = definePrimitive({
      type: 'reversed',
      schema: z.object({
        type: z.literal('reversed'),
        first: childNode(),
        second: childNode(),
      }),
      catalog: catalog('reversed'),
      examples: [] as {
        type: 'reversed';
        first: PrimitiveNode;
        second: PrimitiveNode;
      }[],
      renderers,
      children: (n) => [
        { node: n.second, path: 'second' },
        { node: n.first, path: 'first' },
      ],
    });
    const validate = createCompositionValidator([reversed, kpi]);

    expect(
      reversed.children!({
        type: 'reversed',
        first: node('1'),
        second: node('2'),
      }).map(({ path }) => path)
    ).toEqual(['second', 'first']);
    expect(
      validate({
        type: 'view',
        body: [
          {
            type: 'reversed',
            first: node('1'),
            second: { type: 'x' },
          } as PrimitiveNode,
        ],
      }).errors.map(({ path }) => path)
    ).toEqual(['body[0].second.type']);
  });

  it.each([
    ['a union', z.union([childNode(), z.string()])],
    ['a record', z.record(z.string(), childNode())],
    ['a tuple', z.tuple([childNode()])],
    ['an array in an array', z.array(z.array(childNode()))],
    [
      'a lazy schema in a union',
      z.union([z.string(), z.lazy(() => childNode())]),
    ],
    ['a schema that contains itself', recursiveSlot],
  ])('throws at definition for a slot under %s', (_shape, slot) => {
    const define = () =>
      definePrimitive({
        type: 'odd',
        schema: z.object({ type: z.literal('odd'), slot }),
        catalog: catalog('odd'),
        examples: [] as { type: 'odd' }[],
        renderers,
      });

    expect(define).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'UNSUPPORTED_CHILD_SLOT',
      })
    );
    expect(define).toThrow('write schemaFor and children by hand');
  });

  it('derives nothing when the definition declares both', () => {
    const odd = definePrimitive({
      type: 'odd',
      schema: z.object({
        type: z.literal('odd'),
        slot: z.record(z.string(), childNode()),
      }),
      schemaFor: (bodyNode) =>
        z.object({
          type: z.literal('odd'),
          slot: z.record(z.string(), bodyNode),
        }),
      catalog: catalog('odd'),
      examples: [] as { type: 'odd'; slot: Record<string, PrimitiveNode> }[],
      renderers,
      children: (n) =>
        Object.entries(n.slot).map(([key, child]) => ({
          node: child,
          path: `slot.${key}`,
        })),
    });

    expect(
      createCompositionValidator([odd, kpi])({
        type: 'view',
        body: [{ type: 'odd', slot: { a: { type: 'kpi' } } } as PrimitiveNode],
      }).errors.map(({ path }) => path)
    ).toEqual(['body[0].slot.a.value']);
  });

  it('defines a recursive schema with no slot, without running default factories', () => {
    let calls = 0;
    const tree = definePrimitive({
      type: 'tree',
      schema: z.object({
        type: z.literal('tree'),
        root: recursiveItem,
        label: z.union([
          z.string().default(() => {
            calls += 1;
            return 'x';
          }),
          z.number(),
        ]),
      }),
      catalog: catalog('tree'),
      examples: [] as { type: 'tree' }[],
      renderers,
    });

    expect(tree.children).toBeUndefined();
    expect(calls).toBe(0);
  });

  it('leaves a leaf without children or schemaFor', () => {
    expect(kpi.children).toBeUndefined();
    expect(kpi.schemaFor).toBeUndefined();
  });
});
