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
  primitiveSchemaRewrite,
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
    catalog: {
      type: 'probe',
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: { type: 'probe' },
    },
    examples: [{ type: 'probe' }],
    schema,
    renderers: { react: () => null, text: () => '', markdown: () => [] },
  });

describe('definePrimitive node fields', () => {
  it('adds an optional id and surfaces to a closed schema', () => {
    const { schema } = primitiveWith(z.object({ type: z.literal('probe') }));
    expect(
      schema.safeParse({ type: 'probe', id: 'a', surfaces: ['text'] }).success
    ).toBe(true);
    expect(schema.safeParse({ type: 'probe', extra: 1 }).success).toBe(false);
  });

  it('keeps a loose schema loose', () => {
    const { schema } = primitiveWith(
      z.looseObject({ type: z.literal('probe') })
    );
    expect(schema.safeParse({ type: 'probe', extra: 1 }).success).toBe(true);
  });

  it('rejects id or surfaces in a container schemaFor result', () => {
    for (const field of ['id', 'surfaces']) {
      const container = definePrimitive({
        type: 'probe',
        catalog: {
          type: 'probe',
          purpose: '',
          useWhen: [],
          avoidWhen: [],
          example: { type: 'probe' },
        },
        examples: [{ type: 'probe' }],
        schema: z.object({ type: z.literal('probe') }),
        schemaFor: () =>
          z.object({ type: z.literal('probe'), [field]: z.number() }),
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
        type: z.literal('probe'),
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
    const { schema } = primitiveWith(z.object({ type: z.literal('probe') }));
    expect(() => primitiveWith(derive(schema))).not.toThrow();
  });

  it('rejects a derived schema that redeclares a node field', () => {
    const { schema } = primitiveWith(z.object({ type: z.literal('probe') }));
    expect(() => primitiveWith(schema.extend({ id: z.number() }))).toThrow(
      expect.objectContaining({ code: 'RESERVED_NODE_FIELD' })
    );
  });

  it('accepts the schema of a primitive it already defined', () => {
    const { schema } = primitiveWith(z.object({ type: z.literal('probe') }));
    expect(() => primitiveWith(schema)).not.toThrow();
  });

  it.each(['id', 'surfaces'])('rejects a schema declaring %s', (field) => {
    expect(() =>
      primitiveWith(z.object({ type: z.literal('probe'), [field]: z.number() }))
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'RESERVED_NODE_FIELD',
      })
    );
  });
});

describe('definePrimitive schema rewrites', () => {
  const probe = (shape: z.ZodRawShape) =>
    z.object({ type: z.literal('probe'), ...shape });
  const rewriteError = (path: string, method: string): unknown =>
    expect.objectContaining({
      name: 'IsomerError',
      code: 'SCHEMA_REWRITES_INPUT',
      message: expect.stringContaining(
        `\`probe\` field \`${path}\` uses \`${method}\``
      ) as unknown,
    });

  it.each([
    ['.default()', z.string().default('a')],
    ['.default()', z.string().optional().default('a')],
    ['.prefault()', z.string().prefault('a')],
    ['.catch()', z.string().catch('a')],
    ['.transform()', z.string().transform((value) => value)],
    ['z.preprocess()', z.preprocess((value) => value, z.string())],
    [
      '.overwrite()',
      z
        .string()
        .pipe(z.string())
        .overwrite((value) => value.trim()),
    ],
    ['z.codec()', z.stringbool()],
    ['z.success()', z.success(z.string())],
    ['z.coerce', z.coerce.number()],
    ['.overwrite()', z.string().trim()],
    ['.overwrite()', z.string().overwrite((value) => value)],
    ['{ normalize: true }', z.url({ normalize: true })],
    ['{ normalize: true }', z.string().url({ normalize: true })],
  ])('rejects %s on a field', (method, field) => {
    expect(() => primitiveWith(probe({ tone: field }))).toThrow(
      rewriteError('tone', method)
    );
  });

  it.each([
    ['.default()', z.string().default('a'), 'Declare the field `.optional()`'],
    [
      '.catch()',
      z.string().catch('a'),
      "Use the field's own schema so an invalid value is a validation error.",
    ],
    [
      '.transform()',
      z.string().transform((value) => value),
      'Declare the input schema alone and convert in the renderer.',
    ],
    [
      'z.coerce',
      z.coerce.number(),
      'Use the plain schema of the type an author writes.',
    ],
    [
      '.overwrite()',
      z.string().trim(),
      'Use a refinement to reject the unnormalized value',
    ],
  ])('advises how to replace %s', (_method, field, advice) => {
    expect(() => primitiveWith(probe({ tone: field }))).toThrow(
      expect.objectContaining({
        message: expect.stringContaining(advice) as unknown,
      })
    );
  });

  it('names a nested object field and an array element', () => {
    expect(() =>
      primitiveWith(
        probe({ meta: z.object({ tone: z.string().default('a') }).optional() })
      )
    ).toThrow(rewriteError('meta.tone', '.default()'));
    expect(() =>
      primitiveWith(
        probe({ items: z.array(z.object({ n: z.coerce.number() })) })
      )
    ).toThrow(rewriteError('items[].n', 'z.coerce'));
    expect(() =>
      primitiveWith(probe({ tags: z.array(z.string().catch('x')) }))
    ).toThrow(rewriteError('tags[]', '.catch()'));
  });

  it('accepts a plain pipe and finds transforms within a pipe', () => {
    expect(() =>
      primitiveWith(probe({ tone: z.string().pipe(z.email()) }))
    ).not.toThrow();
    expect(() =>
      primitiveWith(
        probe({ tone: z.string().pipe(z.string().transform((value) => value)) })
      )
    ).toThrow(rewriteError('tone', '.transform()'));
  });

  it('finds a rewrite inside a union and a lazy schema', () => {
    expect(() =>
      primitiveWith(
        probe({ value: z.union([z.number(), z.string().default('a')]) })
      )
    ).toThrow(rewriteError('value', '.default()'));
    expect(() =>
      primitiveWith(probe({ value: z.lazy(() => z.string().trim()) }))
    ).toThrow(rewriteError('value', '.overwrite()'));
  });

  it('rejects a rewrite on the schema itself', () => {
    expect(() =>
      primitiveWith(
        z
          .object({ type: z.literal('probe'), label: z.string() })
          .overwrite((node) => node)
      )
    ).toThrow(
      expect.objectContaining({
        code: 'SCHEMA_REWRITES_INPUT',
        message: expect.stringContaining("`probe`'s schema uses") as unknown,
      })
    );
  });

  it('accepts a recursive schema and value-preserving wrappers', () => {
    interface Tree {
      label?: string | undefined;
      children?: Tree[] | undefined;
    }
    const tree: z.ZodType<Tree> = z.lazy(() =>
      z.object({
        label: z.string().optional(),
        children: z.array(tree).optional(),
      })
    );
    expect(() =>
      primitiveWith(
        probe({
          tree,
          tone: z.enum(['a', 'b']).optional().describe('Absent means `a`.'),
          note: z.string().nullable().readonly(),
          size: z
            .number()
            .min(1)
            .refine((value) => value < 10),
        })
      )
    ).not.toThrow();
  });

  const container = (
    schemaFor: (bodyNode: z.ZodType<unknown>) => z.ZodObject,
    schema: z.ZodObject = z.object({
      type: z.literal('probe'),
      children: z.array(unresolvedBodyNodeSchema),
    })
  ) =>
    definePrimitive({
      type: 'probe',
      catalog: {
        type: 'probe',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'probe' },
      },
      examples: [{ type: 'probe' }],
      schema,
      schemaFor,
      renderers: { react: () => null, text: () => '', markdown: () => [] },
    });

  it('stops at a container child slot that holds a foreign node', () => {
    const foreign = z.object({
      type: z.literal('foreign'),
      n: z.coerce.number(),
    });
    const defined = container((bodyNode) =>
      z.object({ type: z.literal('probe'), children: z.array(bodyNode) })
    );
    expect(
      defined
        .schemaFor?.(z.discriminatedUnion('type', [foreign]))
        .safeParse({ type: 'probe', children: [{ type: 'foreign', n: '1' }] })
        .success
    ).toBe(true);
  });

  it('rejects a rewrite in a container schemaFor result when it is called', () => {
    const defined = container((bodyNode) =>
      z.object({
        type: z.literal('probe'),
        children: z.array(bodyNode),
        gap: z.number().default(8),
      })
    );
    expect(() => defined.schemaFor?.(z.object({}))).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'SCHEMA_REWRITES_INPUT',
        message: expect.stringContaining(
          'primitive schemaFor: `probe` field `gap` uses `.default()`'
        ) as unknown,
      })
    );
    expect(primitiveSchemaRewrite(defined)).toContain(
      'field `gap` uses `.default()`'
    );
  });

  it('lets schemaFor refer to the primitive it defines', () => {
    const defined: ReturnType<typeof container> = container((bodyNode) =>
      defined.schema.extend({ children: z.array(bodyNode) })
    );
    expect(() => defined.schemaFor?.(z.object({}))).not.toThrow();
  });

  it('accepts a z.lazy whose target is declared after the primitive', () => {
    const define = () =>
      primitiveWith(probe({ details: z.lazy(() => details) }));
    expect(define).not.toThrow();
    const details = z.object({ note: z.string() });
    expect(define).not.toThrow();
  });
});

describe('definePrimitive icon', () => {
  const icon = {
    svg: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="3" fill="currentColor"/></svg>',
  };
  const base = {
    type: 'probe',
    catalog: {
      type: 'probe',
      name: 'Probe',
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: { type: 'probe' },
    },
    examples: [{ type: 'probe' }],
    schema: z.object({ type: z.literal('probe') }),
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
    catalog: {
      type: 'probe',
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: { type: 'probe' },
    },
    examples: [{ type: 'probe' }],
    renderers: { react: () => null, text: () => '', markdown: () => [] },
  };

  it('copies a root schema description onto the catalog', () => {
    const defined = definePrimitive({
      ...base,
      schema: z
        .object({ type: z.literal('probe') })
        .describe('From the schema.'),
    });
    expect(defined.catalog.description).toBe('From the schema.');
  });

  it('keeps a catalog description over the schema one', () => {
    const catalog = { ...base.catalog, description: 'From the catalog.' };
    const defined = definePrimitive({
      ...base,
      catalog,
      schema: z
        .object({ type: z.literal('probe') })
        .describe('From the schema.'),
    });
    expect(defined.catalog).toBe(catalog);
  });

  it('adds no catalog description when none is declared', () => {
    const defined = definePrimitive({
      ...base,
      schema: z.object({ type: z.literal('probe') }),
    });
    expect(defined.catalog).toBe(base.catalog);
    expect(Object.hasOwn(defined.catalog, 'description')).toBe(false);
  });
});
