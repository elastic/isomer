/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement, Fragment, type ReactNode } from 'react';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z, type ZodType } from 'zod';

import {
  definePrimitive,
  type PrimitiveNode,
} from '../define/primitive_module';

import {
  type AuthoredChildBrand,
  fromChildren,
  fromNodeChildren,
  fromTextChildren,
  readAuthoredSpec,
} from './authored_fields';
import { buildJsxShim } from './jsx_shim';
import { brandedGroup, primitives } from './jsx_shim.fixtures';

type Assert<T extends true> = T;

interface CellProps {
  width?: string;
  children?: ReactNode;
}

const rowSchemaFor = (bodyNodeSchema: ZodType) =>
  z.object({
    type: z.literal('row'),
    items: fromChildren(
      'cell',
      z
        .array(z.object({ width: z.string().optional(), node: bodyNodeSchema }))
        .min(1),
      {
        toItem({ width, children }: CellProps, { parseChildren }) {
          return {
            width,
            node: parseChildren(children)[0] ?? { type: 'note' },
          };
        },
      }
    ),
  });

const defined = definePrimitive({
  type: 'row' as const,
  catalog: {
    type: 'row',
    purpose: 'Lay out cells.',
    useWhen: [],
    avoidWhen: [],
    example: { type: 'row', items: [] },
  },
  examples: [{ type: 'row' as const, items: [{ node: { type: 'note' } }] }],
  schema: rowSchemaFor(z.object({ type: z.string() })),
  renderers: {
    react: () => null,
    text: () => '',
    markdown: () => [],
  },
});

type DefinedItems = (typeof defined.schema)['shape']['items'];
type RecoveredProps =
  DefinedItems extends AuthoredChildBrand<string, infer Props> ? Props : never;

type _BrandSurvivesDefinePrimitive = Assert<
  [RecoveredProps] extends [CellProps]
    ? [CellProps] extends [RecoveredProps]
      ? true
      : false
    : false
>;

interface HandOptional {
  label?: string;
}

const optionalSchema = z.object({
  type: z.literal('badge'),
  label: z.string().optional(),
});
const exactSchema = z.object({
  type: z.literal('badge'),
  label: z.string().exactOptional(),
});

type _HandAssignableToOptional = Assert<
  [HandOptional & { type: 'badge' }] extends [z.infer<typeof optionalSchema>]
    ? true
    : false
>;
type _ExactMatchesHand = Assert<
  [HandOptional & { type: 'badge' }] extends [z.infer<typeof exactSchema>]
    ? [z.infer<typeof exactSchema>] extends [HandOptional & { type: 'badge' }]
      ? true
      : false
    : false
>;

describe('fromChildren', () => {
  it('keeps the child brand on the field through definePrimitive', () => {
    expect(readAuthoredSpec(defined.schema).children[0]?.name).toBe('cell');
    expectTypeOf<RecoveredProps>().toEqualTypeOf<CellProps>();
  });

  it('leaves z.infer of a branded field as the schema output', () => {
    const schema = z.object({
      items: fromChildren(
        'badge',
        z.array(z.object({ label: z.string() })).min(1)
      ),
    });
    expect(schema.parse({ items: [{ label: 'Open' }] }).items).toEqual([
      { label: 'Open' },
    ]);
    expectTypeOf<z.infer<typeof schema>['items'][number]>().toEqualTypeOf<{
      label: string;
    }>();
  });

  it('keeps omitted optionals assignable, and exactOptional mutually so', () => {
    expect(optionalSchema.parse({ type: 'badge' })).toEqual({ type: 'badge' });
    expect(optionalSchema.parse({ type: 'badge', label: undefined })).toEqual({
      type: 'badge',
    });
    expect(exactSchema.parse({ type: 'badge' })).toEqual({ type: 'badge' });
    expectTypeOf<HandOptional & { type: 'badge' }>().toMatchTypeOf<
      z.infer<typeof optionalSchema>
    >();
  });
});

describe('custom child input schemas', () => {
  it('infers the callback and phantom child props from the input schema', () => {
    const propsSchema = z.strictObject({
      title: z.string(),
      count: z.number().default(1),
    });
    const items = fromChildren(
      'schemaCard',
      z.array(z.object({ label: z.string() })),
      {
        propsSchema,
        toItem(props) {
          expectTypeOf(props.title).toEqualTypeOf<string>();
          expectTypeOf(props.count).toEqualTypeOf<number | undefined>();
          return { label: props.title };
        },
      }
    );
    type Props =
      typeof items extends AuthoredChildBrand<'schemaCard', infer Input>
        ? Input
        : never;
    expectTypeOf<Props>().toEqualTypeOf<
      z.input<typeof propsSchema> & { children?: ReactNode }
    >();
    const object = z.object({ items: items.min(1).describe('Cards.') });
    expect(readAuthoredSpec(object).children[0]?.propsSchema).toBe(propsSchema);
    expect(readAuthoredSpec(object).children[0]?.toItem).toBeDefined();
    expect(() =>
      fromChildren('schemaCard', items, {
        propsSchema: z.strictObject({ title: z.number() }),
        toItem: ({ title }) => ({ label: String(title) }),
      })
    ).toThrow(expect.objectContaining({ code: 'AUTHORED_SCHEMA_REUSED' }));
  });
});

describe('fromNodeChildren', () => {
  const nodeSchema = z.object({ type: z.string() }).loose();
  const embed = {
    type: 'embed' as const,
    schema: z.object({
      type: z.literal('embed'),
      caption: z.string().optional(),
      body: fromNodeChildren(z.array(nodeSchema)).optional(),
    }),
  };
  const gallery = {
    type: 'gallery' as const,
    schema: z.object({
      type: z.literal('gallery'),
      tiles: fromChildren('tile', z.array(z.object({ label: z.string() })), {
        text: 'label',
      }),
      body: fromNodeChildren(z.array(nodeSchema)),
    }),
  };
  const shim = buildJsxShim([...primitives, embed, gallery] as const);

  it('fills the field from primitive elements, nested in turn', () => {
    const { Composition, Embed, Note, Stack } = shim;
    expect(
      shim.toComposition(
        createElement(
          Composition,
          null,
          createElement(
            Embed,
            { caption: 'Shown' },
            createElement(Stack, null, createElement(Note))
          )
        )
      ).body
    ).toEqual([
      {
        type: 'embed',
        caption: 'Shown',
        body: [{ type: 'stack', items: [{ type: 'note' }] }],
      },
    ]);
  });

  it('takes the elements a branded child field leaves', () => {
    const { Composition, Gallery, Note } = shim;
    expect(
      shim.toComposition(
        createElement(
          Composition,
          null,
          createElement(
            Gallery,
            null,
            createElement(Note),
            createElement(Gallery.Tile, null, 'One')
          )
        )
      ).body
    ).toEqual([
      { type: 'gallery', tiles: [{ label: 'One' }], body: [{ type: 'note' }] },
    ]);
  });

  it('rejects a second element for a single-node field', () => {
    const pinned = buildJsxShim([
      { type: 'note' as const },
      {
        type: 'pin' as const,
        schema: z.object({
          type: z.literal('pin'),
          caption: z.string().optional(),
          node: fromNodeChildren(nodeSchema),
        }),
      },
      {
        type: 'card' as const,
        children: (node: { header: PrimitiveNode }) => [
          { node: node.header, path: 'header' },
        ],
      },
    ] as const);
    const { Card, Composition: View, Note: Leaf, Pin } = pinned;
    const twoNotes = [createElement(Leaf), createElement(Leaf)];

    expect(
      pinned.toComposition(
        createElement(View, null, createElement(Pin, null, createElement(Leaf)))
      ).body
    ).toEqual([{ type: 'pin', node: { type: 'note' } }]);
    for (const [element, field] of [
      [createElement(Pin, null, ...twoNotes), 'node'],
      [createElement(Card, null, ...twoNotes), 'header'],
      [
        createElement(Card, {
          header: createElement(Fragment, null, ...twoNotes),
        }),
        'header',
      ],
    ] as const) {
      expect(() =>
        pinned.toComposition(createElement(View, null, element))
      ).toThrow(
        expect.objectContaining({
          code: 'UNEXPECTED_CHILDREN',
          message: `"${field}" takes one node, not 2.`,
        })
      );
    }
  });

  it('reads as a node field on the spec and leaves the prop optional', () => {
    expect(readAuthoredSpec(embed.schema).nodes).toEqual([
      { field: 'body', array: true },
    ]);
    expectTypeOf<Parameters<typeof shim.Gallery>[0]>()
      .toHaveProperty('body')
      .toEqualTypeOf<{ type: string; [key: string]: unknown }[] | undefined>();
  });
});

describe('readAuthoredSpec', () => {
  it('reads a child field as one item or an array, and its own brands from itemSchema', () => {
    const delta = fromChildren('delta', z.object({ label: z.string() }));
    const stat = z.object({ label: z.string(), delta: delta.optional() });
    const spec = readAuthoredSpec(
      z.object({
        stats: fromChildren('stat', z.array(stat), { text: 'label' }),
        title: fromTextChildren(z.string()).optional(),
      })
    );

    expect(spec.children).toMatchObject([
      { field: 'stats', name: 'stat', array: true, textField: 'label' },
    ]);
    expect(spec.text).toEqual([
      { field: 'title', collapseWhitespace: true, optional: true },
    ]);
    expect(
      readAuthoredSpec(spec.children[0]!.itemSchema).children
    ).toMatchObject([
      { field: 'delta', name: 'delta', array: false, optional: true },
    ]);
  });
});

describe('fromChildren through wrappers', () => {
  it.each([
    ['optional', <T extends z.ZodType>(s: T) => s.optional()],
    ['nullable', <T extends z.ZodType>(s: T) => s.nullable()],
    ['default', <T extends z.ZodType>(s: T) => s.default([] as never)],
    ['readonly', <T extends z.ZodType>(s: T) => s.readonly()],
  ])('generates the child component past %s', (_name, wrap) => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      brandedGroup(
        wrap(fromChildren('item', z.array(z.object({ label: z.string() }))))
      ),
    ]);
    expect(Group.Item).toBeDefined();
    const spec = convert(
      createElement(
        Root,
        null,
        createElement(Group, null, createElement(Group.Item, { label: 'A' }))
      )
    );
    expect(spec.body).toEqual([{ type: 'group', items: [{ label: 'A' }] }]);
  });

  it('fills a text field past optional', () => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      {
        type: 'group' as const,
        schema: z.object({
          type: z.literal('group'),
          title: fromTextChildren(z.string()).optional(),
        }),
      },
    ]);
    expect(
      convert(createElement(Root, null, createElement(Group, null, 'Open')))
        .body
    ).toEqual([{ type: 'group', title: 'Open' }]);
  });

  it('allows one plain schema to be branded as two child types', () => {
    const shared = z.array(z.object({ label: z.string() }));
    const item = fromChildren('item', shared);
    const entry = fromChildren('entry', shared);
    expect(
      readAuthoredSpec(z.object({ item, entry })).children.map((c) => c.name)
    ).toEqual(['item', 'entry']);
  });

  it('treats text children as optional when an inner layer is', () => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      {
        type: 'group' as const,
        schema: z.object({
          type: z.literal('group'),
          title: fromTextChildren(z.string().optional().nullable()),
        }),
      },
    ]);
    expect(
      convert(createElement(Root, null, createElement(Group))).body
    ).toEqual([{ type: 'group' }]);
  });

  it('reads the items of a nullable or readonly child array', () => {
    const items = () => z.array(z.object({ label: z.string() }));
    for (const wrapped of [items().nullable(), items().readonly()]) {
      const {
        Composition: Root,
        Group,
        toComposition: convert,
      } = buildJsxShim([brandedGroup(fromChildren('item', wrapped))]);
      expect(
        convert(
          createElement(
            Root,
            null,
            createElement(
              Group,
              null,
              createElement(Group.Item, { label: 'A' })
            )
          )
        ).body
      ).toEqual([{ type: 'group', items: [{ label: 'A' }] }]);
    }
  });

  it('names the function that rebranded a schema', () => {
    const shared = fromTextChildren(z.string());
    expect(() =>
      fromTextChildren(shared, { collapseWhitespace: false })
    ).toThrow(/^fromTextChildren:/);
  });

  it('treats text children as optional when any wrapper layer is', () => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      {
        type: 'group' as const,
        schema: z.object({
          type: z.literal('group'),
          title: fromTextChildren(z.string()).optional().nullable(),
        }),
      },
    ]);
    expect(
      convert(createElement(Root, null, createElement(Group))).body
    ).toEqual([{ type: 'group' }]);
  });

  it.each([
    [
      'a different toItem',
      (s: z.ZodType) => fromChildren('item', s, { toItem: () => ({}) }),
    ],
    [
      'an added text field',
      (s: z.ZodType) => fromChildren('item', s, { text: 'label' }),
    ],
    ['a text brand', (s: z.ZodType) => fromTextChildren(s)],
  ])('refuses to rebrand one instance with %s', (_name, rebrand) => {
    const shared = fromChildren(
      'item',
      z.array(z.object({ label: z.string() })),
      {
        toItem: () => ({}),
      }
    );
    expect(() => rebrand(shared)).toThrow(
      expect.objectContaining({ code: 'AUTHORED_SCHEMA_REUSED' })
    );
  });

  it('allows branding one instance twice the same way', () => {
    const shared = fromChildren(
      'item',
      z.array(z.object({ label: z.string() }))
    );
    expect(() => fromChildren('item', shared)).not.toThrow();
  });
});

describe('brands and cloned schemas', () => {
  const list = () => z.array(z.looseObject({ type: z.string() }));
  const kinds: [string, <T extends ZodType>(schema: T) => T][] = [
    ['fromTextChildren', (schema) => fromTextChildren(schema)],
    ['fromChildren', (schema) => fromChildren('item', schema)],
    ['fromNodeChildren', (schema) => fromNodeChildren(schema)],
  ];
  const brandedFields = (shape: Record<string, ZodType>) => {
    const { children, text, nodes = [] } = readAuthoredSpec(z.object(shape));
    return [...children, ...text, ...nodes].map(({ field }) => field);
  };

  it.each(kinds)(
    '%s leaves clones of a shared schema plain, made before or after it',
    (_name, apply) => {
      const base = list();
      const before = { described: base.describe('Plain.'), min: base.min(1) };
      const branded = apply(base);
      const after = { later: base.describe('Plain.'), laterMin: base.min(1) };
      expect(brandedFields({ ...before, branded, ...after })).toEqual([
        'branded',
      ]);
      expect(() =>
        buildJsxShim([
          {
            type: 'group' as const,
            schema: z.object({
              type: z.literal('group'),
              ...before,
              branded,
              ...after,
            }),
          },
        ])
      ).not.toThrow();
    }
  );

  it.each(kinds)(
    '%s returns a new instance with its metadata',
    (_name, apply) => {
      const schema = list().meta({ title: 'List', description: 'Items.' });
      const expected = z.toJSONSchema(z.object({ field: schema }));
      const branded = apply(schema);
      expect(branded).not.toBe(schema);
      expect(branded.meta()).toEqual({ title: 'List', description: 'Items.' });
      expect(z.toJSONSchema(z.object({ field: branded }))).toEqual(expected);
    }
  );

  it.each(kinds)(
    '%s rejects a schema with an id in the global registry',
    (_name, apply) => {
      const schema = list().meta({ id: `list-${_name}`, title: 'List' });
      expect(() => apply(schema)).toThrow(
        expect.objectContaining({
          name: 'IsomerError',
          code: 'AUTHORED_SCHEMA_HAS_ID',
        })
      );
      expect(() => apply(schema)).toThrow(/first.*id/i);
      expect(schema.meta()).toEqual({ id: `list-${_name}`, title: 'List' });
    }
  );

  it.each(kinds)(
    '%s refuses a wrapped clone with a different brand',
    (name, apply) => {
      const inner =
        name === 'fromChildren'
          ? fromNodeChildren(list()).min(1)
          : fromChildren('item', list()).min(1);
      expect(() => apply(inner.optional())).toThrow(
        expect.objectContaining({ code: 'AUTHORED_SCHEMA_REUSED' })
      );
    }
  );

  it.each(kinds)('%s survives Zod methods and wrappers', (_name, apply) => {
    const branded = apply(list());
    for (const field of [
      branded.min(1),
      branded.describe('Body.'),
      branded.meta({ title: 'Body' }),
      branded.max(5).min(1).describe('Body.'),
      branded.min(1).optional(),
      branded.nullable(),
      branded.readonly(),
    ]) {
      expect(brandedFields({ field })).toEqual(['field']);
    }
  });

  it.each([
    ['method before branding', fromTextChildren(z.string().min(1))],
    [
      'description before branding',
      fromTextChildren(z.string().describe('Body.')),
    ],
    ['method after branding', fromTextChildren(z.string()).min(1)],
    [
      'description after branding',
      fromTextChildren(z.string()).describe('Body.'),
    ],
  ])('converts text children with %s', (_name, body) => {
    const shim = buildJsxShim([
      {
        type: 'note' as const,
        schema: z.object({ type: z.literal('note'), body }),
      },
    ]);
    expect(
      shim.toComposition(
        createElement(
          shim.Composition,
          null,
          createElement(shim.Note, null, 'Hello')
        )
      ).body
    ).toEqual([{ body: 'Hello', type: 'note' }]);
  });

  it.each(['min', 'describe'] as const)(
    'converts child elements after %s',
    (method) => {
      const branded = fromChildren(
        'item',
        z.array(z.object({ label: z.string() }))
      );
      const items =
        method === 'min' ? branded.min(1) : branded.describe('Items.');
      const shim = buildJsxShim([brandedGroup(items)]);
      expect(
        shim.toComposition(
          createElement(
            shim.Composition,
            null,
            createElement(
              shim.Group,
              null,
              createElement(shim.Group.Item, { label: 'A' })
            )
          )
        ).body
      ).toEqual([{ type: 'group', items: [{ label: 'A' }] }]);
    }
  );

  it.each(['min', 'describe'] as const)(
    'converts node children after %s',
    (method) => {
      const branded = fromNodeChildren(z.array(z.object({ type: z.string() })));
      const shim = buildJsxShim([
        { type: 'leaf' as const },
        {
          type: 'note' as const,
          schema: z.object({
            type: z.literal('note'),
            body:
              method === 'min' ? branded.min(1) : branded.describe('Nodes.'),
          }),
        },
      ]);
      expect(
        shim.toComposition(
          createElement(
            shim.Composition,
            null,
            createElement(shim.Note, null, createElement(shim.Leaf))
          )
        ).body
      ).toEqual([{ type: 'note', body: [{ type: 'leaf' }] }]);
    }
  );

  it('keeps a plain input clone plain when another schema is branded', () => {
    const base = z.string();
    fromTextChildren(base);
    const body = base.describe('Plain.');
    const shim = buildJsxShim([
      {
        type: 'note' as const,
        schema: z.object({ type: z.literal('note'), body }),
      },
    ]);
    expect(() =>
      shim.toComposition(
        createElement(
          shim.Composition,
          null,
          createElement(shim.Note, null, 'Hello')
        )
      )
    ).toThrow(
      expect.objectContaining({
        code: 'UNEXPECTED_CHILDREN',
        message: '<Note> takes no JSX children; set its fields through props.',
      })
    );
  });
});
