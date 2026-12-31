/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import {
  type ExampleNode,
  exampleNodes,
  type PrimitiveExample,
  primitiveExamples,
} from './primitive_example';
import { definePrimitive, type PrimitiveNodeOf } from './primitive_module';

const noteSchema = z.object({ body: z.string() });
type NoteNode = PrimitiveNodeOf<'note', typeof noteSchema>;

const bare: NoteNode = { type: 'note', body: 'Plain' };
const named: PrimitiveExample<NoteNode> = {
  name: 'Warning tone',
  description: 'A note that warns.',
  node: { type: 'note', body: 'Careful' },
};

const note = definePrimitive({
  type: 'note',
  catalog: { purpose: '', useWhen: [], avoidWhen: [] },
  examples: [bare, named, { name: 'Short', node: { body: 'Hi' } }],
  schema: noteSchema,
  renderers: { react: () => null, text: () => '', markdown: () => [] },
});

describe('primitive examples', () => {
  it('reads bare and named examples as one shape', () => {
    expect(primitiveExamples(note)).toEqual([
      { node: bare },
      {
        name: 'Warning tone',
        description: 'A note that warns.',
        node: named.node,
      },
      { name: 'Short', node: { type: 'note', body: 'Hi' } },
    ]);
  });

  it('lists the nodes alone', () => {
    expect(exampleNodes(note)).toEqual([
      bare,
      named.node,
      { type: 'note', body: 'Hi' },
    ]);
  });

  it('infers the node type through named examples', () => {
    expectTypeOf(exampleNodes(note)).toEqualTypeOf<NoteNode[]>();
  });

  it('keeps every node type across a union of definitions', () => {
    const chart = definePrimitive({
      type: 'chart',
      catalog: { purpose: '', useWhen: [], avoidWhen: [] },
      examples: [{ series: 1 }],
      schema: z.object({ series: z.number() }),
      renderers: { react: () => null, text: () => '', markdown: () => [] },
    });
    type ChartNode = Parameters<typeof chart.renderers.text>[0];
    expectTypeOf<ChartNode['series']>().toEqualTypeOf<number>();
    const registry = [note, chart];
    expectTypeOf(
      registry.flatMap((definition) => exampleNodes(definition))
    ).toEqualTypeOf<(NoteNode | ChartNode)[]>();
    expectTypeOf<
      ExampleNode<(typeof registry)[number]['examples'][number]>
    >().toEqualTypeOf<NoteNode | ChartNode>();
  });
});
