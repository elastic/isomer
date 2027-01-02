/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import type { PrimitivePack } from '../pack/primitive_pack';

import {
  type DefaultPackTypes,
  definePrimitive,
  definePrimitiveFor,
  primitiveCatalogEntry,
  type PrimitiveNodeOf,
  primitiveNodeSchema,
  type PrimitiveRenderContext,
  type SurfaceMap,
  unresolvedBodyNodeSchema,
} from './primitive_module';
import type { SlackBlock } from './slack_blocks';

interface WideTheme {
  text: string;
  background: string;
}

interface NarrowTheme {
  text: string;
}

const assertThemeBound = (wide: PrimitivePack<WideTheme>): void => {
  // @ts-expect-error a pack needing a richer palette must not fit a narrower slot
  const narrow: PrimitivePack<NarrowTheme> = wide;
  void narrow;
};

describe('PrimitivePack theme bound', () => {
  it('rejects a pack that needs a richer palette than the slot supplies', () => {
    expect(assertThemeBound).toEqual(expect.any(Function));
  });
});

describe('SurfaceMap slack payload', () => {
  it('defaults the slack payload type to Block Kit', () => {
    expectTypeOf<SurfaceMap['slack']['output']>().toEqualTypeOf<
      SlackBlock | readonly SlackBlock[]
    >();
  });

  it('binds a slack payload type when one is supplied', () => {
    interface DividerPack extends DefaultPackTypes {
      slackBlock: { type: 'divider' };
    }
    expectTypeOf<SurfaceMap<DividerPack>['slack']['output']>().toEqualTypeOf<
      { type: 'divider' } | readonly { type: 'divider' }[]
    >();
  });
});

const primitiveWith = (schema: z.ZodObject) =>
  definePrimitive({
    type: 'probe',
    catalog: { purpose: '', useWhen: [], avoidWhen: [] },
    examples: [{}],
    schema,
    renderers: { react: () => null, text: () => '', markdown: () => [] },
  });

describe('definePrimitive node fields', () => {
  it('adds an optional id and surfaces to a closed schema', () => {
    const { schema } = primitiveWith(z.object({}));
    expect(
      schema.safeParse({ type: 'probe', id: 'a', surfaces: ['text'] }).success
    ).toBe(true);
    expect(schema.safeParse({ type: 'probe', extra: 1 }).success).toBe(false);
  });

  it('keeps a loose schema loose', () => {
    const { schema } = primitiveWith(z.looseObject({}));
    expect(schema.safeParse({ type: 'probe', extra: 1 }).success).toBe(true);
  });

  it('rejects id or surfaces in a container schemaFor result', () => {
    for (const field of ['id', 'surfaces']) {
      const container = definePrimitive({
        type: 'probe',
        catalog: { purpose: '', useWhen: [], avoidWhen: [] },
        examples: [{}],
        schema: z.object({}),
        schemaFor: () => z.object({ [field]: z.number() }),
        renderers: { react: () => null, text: () => '', markdown: () => [] },
      });
      expect(() => container.schemaFor?.(z.object({}))).toThrow(
        expect.objectContaining({ code: 'RESERVED_NODE_FIELD' })
      );
    }
  });

  it('accepts a schema another copy of the SDK defined', () => {
    const mark = <T extends z.ZodType>(schema: T): T =>
      Object.defineProperty(schema, Symbol.for('elastic.isomer.node_field'), {
        value: true,
      });
    const fromOtherCopy = z
      .object({
        id: mark(z.string().optional()),
        surfaces: mark(z.array(z.string()).optional()),
      })
      .strict();
    expect(() => primitiveWith(fromOtherCopy)).not.toThrow();
  });

  it.each([
    ['extend', (s: z.ZodObject) => s.extend({ extra: z.string() })],
    ['strict', (s: z.ZodObject) => s.strict()],
    ['describe', (s: z.ZodObject) => s.describe('probe')],
    ['partial', (s: z.ZodObject) => s.partial()],
    ['partial twice', (s: z.ZodObject) => s.partial().partial()],
    ['pick', (s: z.ZodObject) => s.pick({ type: true, id: true })],
    ['omit', (s: z.ZodObject) => s.omit({ surfaces: true })],
  ])('accepts a schema derived from a defined one with %s', (_name, derive) => {
    const { schema } = primitiveWith(z.object({}));
    expect(() => primitiveWith(derive(schema))).not.toThrow();
  });

  it('rejects a derived schema that redeclares a node field', () => {
    const { schema } = primitiveWith(z.object({}));
    expect(() => primitiveWith(schema.extend({ id: z.number() }))).toThrow(
      expect.objectContaining({ code: 'RESERVED_NODE_FIELD' })
    );
  });

  it('accepts the schema of a primitive it already defined', () => {
    const { schema } = primitiveWith(z.object({}));
    expect(() => primitiveWith(schema)).not.toThrow();
  });

  it.each(['id', 'surfaces'])('rejects a schema declaring %s', (field) => {
    expect(() => primitiveWith(z.object({ [field]: z.number() }))).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'RESERVED_NODE_FIELD',
      })
    );
  });
});

describe('definePrimitive icon', () => {
  const icon = {
    svg: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="3" fill="currentColor"/></svg>',
  };
  const base = {
    type: 'probe',
    catalog: { name: 'Probe', purpose: '', useWhen: [], avoidWhen: [] },
    examples: [{}],
    schema: z.object({}),
    renderers: { react: () => null, text: () => '', markdown: () => [] },
  };

  it('keeps icon and catalog.name', () => {
    const defined = definePrimitive({ ...base, icon });
    expect(defined.icon).toBe(icon);
    expect(defined.catalog.name).toBe('Probe');
  });

  it('keeps icon through definePrimitiveFor', () => {
    expect(definePrimitiveFor<DefaultPackTypes>()({ ...base, icon }).icon).toBe(
      icon
    );
  });

  it('adds no icon key when none is declared', () => {
    expect(Object.hasOwn(definePrimitive(base), 'icon')).toBe(false);
  });
});

describe('definePrimitive description', () => {
  const base = {
    type: 'probe',
    catalog: { purpose: '', useWhen: [], avoidWhen: [] },
    examples: [{}],
    renderers: { react: () => null, text: () => '', markdown: () => [] },
  };

  it('copies a root schema description onto the catalog', () => {
    const defined = definePrimitive({
      ...base,
      schema: z.object({}).describe('From the schema.'),
    });
    expect(defined.catalog.description).toBe('From the schema.');
  });

  it('keeps a catalog description over the schema one', () => {
    const catalog = { ...base.catalog, description: 'From the catalog.' };
    const defined = definePrimitive({
      ...base,
      catalog,
      schema: z.object({}).describe('From the schema.'),
    });
    expect(defined.catalog.description).toBe('From the catalog.');
  });

  it('adds no catalog description when none is declared', () => {
    const defined = definePrimitive({
      ...base,
      schema: z.object({}),
    });
    expect(defined.catalog).not.toBe(base.catalog);
    expect(defined.catalog).toEqual({
      ...base.catalog,
      type: 'probe',
      example: { type: 'probe' },
    });
    expect(Object.hasOwn(defined.catalog, 'description')).toBe(false);
  });
});

describe('definePrimitive from a schema', () => {
  const leaf = {
    react: () => null,
    text: () => '',
    markdown: () => [],
  };

  const kpi = definePrimitive({
    type: 'kpi',
    schema: z
      .object({
        label: z.string().min(1),
        tone: z.enum(['good', 'bad']).optional(),
      })
      .describe('One measured value.')
      .check((ctx) => {
        if (ctx.value.label === 'forbidden') {
          ctx.issues.push({ code: 'custom', message: 'no', input: ctx.value });
        }
      }),
    catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
    examples: [
      { label: 'Error rate' },
      { name: 'Good', node: { label: 'Uptime', tone: 'good' } },
    ],
    renderers: {
      ...leaf,
      text: (node) => `${node.label}${node.tone ?? ''}`,
    },
  });

  it('types the node from the schema input, with the literal type', () => {
    type Node = Parameters<typeof kpi.renderers.text>[0];
    expectTypeOf<Node['type']>().toEqualTypeOf<'kpi'>();
    expectTypeOf<Node['tone']>().toEqualTypeOf<'good' | 'bad' | undefined>();
    expectTypeOf(kpi.type).toEqualTypeOf<'kpi'>();
  });

  it("fits a derived node into a container's child slot", () => {
    type Node = Parameters<typeof kpi.renderers.text>[0];
    expectTypeOf<Node>().toExtend<z.input<typeof unresolvedBodyNodeSchema>>();
  });

  it('types the node of a schema with no fields', () => {
    const rest = {
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{}],
      renderers: leaf,
    };
    const closed = definePrimitive({
      type: 'closed',
      schema: z.object({}),
      ...rest,
    });
    const loose = definePrimitive({
      type: 'loose',
      schema: z.looseObject({}),
      ...rest,
    });
    type Closed = Parameters<typeof closed.renderers.text>[0];
    type Loose = Parameters<typeof loose.renderers.text>[0];
    expectTypeOf({ type: 'closed' as const }).toExtend<Closed>();
    expectTypeOf({ type: 'loose' as const, extra: 1 }).toExtend<Loose>();
    expect([...closed.examples, ...loose.examples]).toEqual([
      { type: 'closed' },
      { type: 'loose' },
    ]);
  });

  it('types the node of a catchall schema by its declared fields', () => {
    const schema = z.object({ label: z.string() }).catchall(z.number());
    const metrics = definePrimitive({
      type: 'metrics',
      schema,
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ label: 'load', cpu: 1 }],
      renderers: { ...leaf, text: (node) => node.label },
    });
    const node: PrimitiveNodeOf<'metrics', typeof schema> = {
      type: 'metrics',
      id: 'm',
      label: 'load',
      cpu: 1,
    };
    expectTypeOf(node.label).toEqualTypeOf<string>();
    expect(metrics.schema.safeParse(node).success).toBe(true);
    expect(metrics.schema.safeParse({ ...node, cpu: 'high' }).success).toBe(
      false
    );
  });

  it('accepts named examples of loose and catchall schemas', () => {
    const catalog = { purpose: 'p', useWhen: [], avoidWhen: [] };
    const loose = definePrimitive({
      type: 'loose',
      schema: z.looseObject({ label: z.string() }),
      catalog,
      examples: [{ name: 'First', node: { label: 'a' } }],
      renderers: leaf,
    });
    const metrics = definePrimitive({
      type: 'metrics',
      schema: z.object({ label: z.string() }).catchall(z.number()),
      catalog,
      examples: [{ name: 'Load', node: { label: 'load', cpu: 1 } }],
      renderers: leaf,
    });
    expect([...loose.examples, ...metrics.examples]).toEqual([
      { name: 'First', node: { type: 'loose', label: 'a' } },
      { name: 'Load', node: { type: 'metrics', label: 'load', cpu: 1 } },
    ]);
  });

  it('puts type first and keeps the checks and description', () => {
    expect(Object.keys(kpi.schema.shape)).toEqual([
      'type',
      'label',
      'tone',
      'id',
      'surfaces',
    ]);
    expect(kpi.schema.safeParse({ type: 'kpi', label: 'x' }).success).toBe(
      true
    );
    expect(
      kpi.schema.safeParse({ type: 'kpi', label: 'forbidden' }).success
    ).toBe(false);
    expect(kpi.schema.safeParse({ type: 'other', label: 'x' }).success).toBe(
      false
    );
    expect(kpi.catalog.description).toBe('One measured value.');
  });

  it('fills type on the examples and derives the catalog entry', () => {
    expect(kpi.examples).toEqual([
      { type: 'kpi', label: 'Error rate' },
      { name: 'Good', node: { type: 'kpi', label: 'Uptime', tone: 'good' } },
    ]);
    expect(kpi.catalog).toMatchObject({
      type: 'kpi',
      example: { type: 'kpi', label: 'Error rate' },
    });
  });

  it('takes the catalog example from a named first example', () => {
    const named = definePrimitive({
      type: 'named',
      schema: z.object({ label: z.string() }),
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ name: 'First', node: { label: 'a' } }],
      renderers: leaf,
    });
    expect(named.catalog.example).toEqual({ type: 'named', label: 'a' });
  });

  it('keeps an explicit catalog example', () => {
    const explicit = definePrimitive({
      type: 'explicit',
      schema: z.object({ label: z.string() }),
      catalog: {
        purpose: 'p',
        useWhen: [],
        avoidWhen: [],
        example: { label: 'shown' },
      },
      examples: [{ label: 'a' }],
      renderers: leaf,
    });
    expect(explicit.catalog.example).toEqual({
      type: 'explicit',
      label: 'shown',
    });
  });

  it('treats an entry with no type as a bare node when the schema has a node field', () => {
    const holder = definePrimitive({
      type: 'holder',
      schema: z.object({ name: z.string(), node: z.string() }),
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ name: 'a', node: 'b' }],
      renderers: leaf,
    });
    expect(holder.examples).toEqual([{ type: 'holder', name: 'a', node: 'b' }]);
  });

  it('accepts a schema that declares the same literal, and moves it first', () => {
    const same = definePrimitive({
      type: 'same',
      schema: z.object({ label: z.string(), type: z.literal('same') }),
      catalog: { type: 'same', purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ type: 'same', label: 'a' }],
      renderers: leaf,
    });
    expect(Object.keys(same.schema.shape).slice(0, 2)).toEqual([
      'type',
      'label',
    ]);
  });

  it.each([
    ['a different literal', z.literal('other')],
    ['a string', z.string()],
    ['an enum', z.enum(['probe', 'other'])],
  ])('rejects a schema whose type is %s', (_name, type) => {
    expect(() =>
      definePrimitive({
        type: 'probe',
        schema: z.object({ type }),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
        examples: [{}],
        renderers: leaf,
      } as never)
    ).toThrow(expect.objectContaining({ code: 'PRIMITIVE_TYPE_MISMATCH' }));
  });

  it('rejects a mismatched literal at compile time', () => {
    const define = () =>
      definePrimitive({
        type: 'probe',
        // @ts-expect-error the schema's type literal must be the primitive's
        schema: z.object({ type: z.literal('other') }),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
        // @ts-expect-error nothing can match a schema of the wrong type
        examples: [{}],
        renderers: leaf,
      });
    expect(define).toThrow(
      expect.objectContaining({ code: 'PRIMITIVE_TYPE_MISMATCH' })
    );
  });

  it.each([
    ['catalog.type', { catalog: { type: 'other' } }],
    ['catalog.example', { catalog: { example: { type: 'other' } } }],
    ['an example', { examples: [{ type: 'other' }] }],
    ['a named example', { examples: [{ name: 'n', node: { type: 'other' } }] }],
  ])('rejects a different type on %s', (_name, override) => {
    const { catalog, ...rest } = override as {
      catalog?: object;
      examples?: object[];
    };
    expect(() =>
      definePrimitive({
        type: 'probe',
        schema: z.object({}),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [], ...catalog },
        examples: [{}],
        renderers: leaf,
        ...rest,
      } as never)
    ).toThrow(expect.objectContaining({ code: 'PRIMITIVE_TYPE_MISMATCH' }));
  });

  it('rejects a primitive with no example for the catalog', () => {
    expect(() =>
      definePrimitive({
        type: 'probe',
        schema: z.object({}),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
        examples: [],
        renderers: leaf,
      })
    ).toThrow(expect.objectContaining({ code: 'MISSING_PRIMITIVE_EXAMPLE' }));
  });

  it("rejects a node type that is not the schema's", () => {
    interface KpiNode {
      type: 'kpi';
      label: string;
      value: number;
    }
    const define = () =>
      // @ts-expect-error the node type comes from the schema alone
      definePrimitive<KpiNode>({
        type: 'kpi',
        schema: z.object({ totally: z.boolean() }),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
        examples: [{ totally: true }],
        renderers: leaf,
      });
    expect(define).toEqual(expect.any(Function));
  });

  it('rejects examples and renderers that disagree with the schema', () => {
    const define = () =>
      definePrimitive({
        type: 'num',
        schema: z.object({ n: z.number() }),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
        // @ts-expect-error an example must match the schema
        examples: [{ n: 'not a number' }],
        renderers: {
          ...leaf,
          /* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
          // @ts-expect-error a number has no toUpperCase
          text: (node) => node.n.toUpperCase(),
          /* eslint-enable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
        },
      });
    expect(define).toEqual(expect.any(Function));
  });

  it('rejects an example field the schema does not declare', () => {
    const define = () =>
      definePrimitive({
        type: 'num',
        schema: z.object({ n: z.number() }),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
        // @ts-expect-error bogus is not a field
        examples: [{ n: 1, bogus: true }],
        renderers: leaf,
      });
    expect(define).toEqual(expect.any(Function));
  });

  it('holds examples of a loose schema to its declared fields', () => {
    const define = () =>
      definePrimitive({
        type: 'loose',
        schema: z.looseObject({ n: z.number() }),
        catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
        // @ts-expect-error n is required
        examples: [{}],
        renderers: leaf,
      });
    expect(define).toEqual(expect.any(Function));
  });

  it('accepts a matching literal that .partial() wrapped, and requires it again', () => {
    const schema = primitiveNodeSchema(
      'probe',
      z.object({ type: z.literal('probe'), label: z.string() }).partial()
    );
    expectTypeOf<z.input<typeof schema>['type']>().toEqualTypeOf<'probe'>();
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ type: 'probe' }).success).toBe(true);
  });

  it('prepends type to a container schemaFor result', () => {
    const holder = definePrimitive({
      type: 'wrap',
      schema: z.object({ items: z.array(z.looseObject({ type: z.string() })) }),
      schemaFor: (bodyNode) => z.object({ items: z.array(bodyNode) }),
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ items: [] }],
      renderers: leaf,
    });
    const bound = holder.schemaFor?.(z.object({ type: z.literal('x') }));
    expect(Object.keys(bound?.shape ?? {})).toEqual([
      'type',
      'items',
      'id',
      'surfaces',
    ]);
    expect(bound?.safeParse({ type: 'wrap', items: [] }).success).toBe(true);
  });

  it('rejects a container schemaFor result with a different type', () => {
    const holder = definePrimitive({
      type: 'wrap',
      schema: z.object({}),
      schemaFor: () => z.object({ type: z.literal('other') }),
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{}],
      renderers: leaf,
    });
    expect(() => holder.schemaFor?.(z.object({}))).toThrow(
      expect.objectContaining({ code: 'PRIMITIVE_TYPE_MISMATCH' })
    );
  });

  it('builds the same schema through primitiveNodeSchema', () => {
    const schema = primitiveNodeSchema('kpi', z.object({ label: z.string() }));
    expect(z.toJSONSchema(schema)).toEqual(
      z.toJSONSchema(
        definePrimitive({
          type: 'kpi',
          schema: z.object({ label: z.string() }),
          catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
          examples: [{ label: 'a' }],
          renderers: leaf,
        }).schema
      )
    );
    expectTypeOf<z.input<typeof schema>['type']>().toEqualTypeOf<'kpi'>();
  });

  it('completes the same catalog entry through primitiveCatalogEntry, type first', () => {
    const schema = z.object({ label: z.string() }).describe('One value.');
    const catalog = { purpose: 'p', useWhen: [], avoidWhen: [] };
    const examples = [{ name: 'First', node: { label: 'a' } }];
    const entry = primitiveCatalogEntry({
      type: 'kpi',
      schema,
      catalog,
      examples,
    });
    expect(entry).toEqual(
      definePrimitive({
        type: 'kpi',
        schema,
        catalog,
        examples,
        renderers: leaf,
      }).catalog
    );
    expect(Object.keys(entry)).toEqual([
      'type',
      'purpose',
      'useWhen',
      'avoidWhen',
      'example',
      'description',
    ]);
    expectTypeOf(entry.example).toEqualTypeOf<
      PrimitiveNodeOf<'kpi', typeof schema>
    >();
  });

  it('names primitiveCatalogEntry in its errors', () => {
    const schema = z.object({ label: z.string() });
    const catalog = { purpose: 'p', useWhen: [], avoidWhen: [] };
    expect(() =>
      primitiveCatalogEntry({ type: 'kpi', schema, catalog, examples: [] })
    ).toThrow(
      /^primitiveCatalogEntry: primitive "kpi" has no `catalog.example`/
    );
    expect(() =>
      primitiveCatalogEntry({
        type: 'kpi',
        schema,
        catalog,
        // @ts-expect-error an example's type must be the primitive's
        examples: [{ type: 'other', label: 'a' }],
      })
    ).toThrow(
      /^primitiveCatalogEntry: primitive "kpi" has an example of type "other"/
    );
  });

  it('rejects an example that mixes a node with a named entry', () => {
    const schema = z.object({ n: z.number() });
    const catalog = { purpose: 'p', useWhen: [], avoidWhen: [] };
    const bare = () =>
      definePrimitive({
        type: 'num',
        schema,
        catalog,
        // @ts-expect-error a bare node has no name
        examples: [{ n: 1, name: 'One' }],
        renderers: leaf,
      });
    const named = () =>
      definePrimitive({
        type: 'num',
        schema,
        catalog,
        // @ts-expect-error a named entry holds its fields in node
        examples: [{ name: 'Two', node: { n: 2 }, n: 2 }],
        renderers: leaf,
      });
    expect([bare, named]).toEqual([expect.any(Function), expect.any(Function)]);
  });

  it('binds pack types through definePrimitiveFor', () => {
    interface NotePack extends DefaultPackTypes {
      context: PrimitiveRenderContext & { accent: string };
    }
    const note = definePrimitiveFor<NotePack>()({
      type: 'note',
      schema: z.object({ text: z.string() }),
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ text: 'a' }],
      renderers: {
        ...leaf,
        react: (node, { context }) => `${node.text}${context.accent}`,
      },
    });
    expectTypeOf(note.type).toEqualTypeOf<'note'>();
  });

  it('infers type from `type` alone, not from parts shared across primitives', () => {
    const shared = {
      note: z.object({ text: z.string() }),
      count: z.object({ n: z.number() }),
      ratio: z.object({ r: z.number() }),
    };
    type Shared =
      | PrimitiveNodeOf<'count', typeof shared.count>
      | PrimitiveNodeOf<'ratio', typeof shared.ratio>
      | PrimitiveNodeOf<'note', typeof shared.note>;
    // A pack's parts, built once for every primitive it defines.
    const parts = () => ({
      sanitize: <TNode extends Shared>(node: TNode): TNode => node,
      metrics: { snapshotHeight: (node: Shared) => node.type.length },
      renderers: leaf,
    });
    const note = definePrimitive({
      type: 'note',
      schema: shared.note,
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ text: 'a' }],
      ...parts(),
    });
    expectTypeOf(note.type).toEqualTypeOf<'note'>();
  });
});
