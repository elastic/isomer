/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type ComponentType,
  createElement,
  Fragment,
  type ReactNode,
} from 'react';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import {
  definePrimitive,
  type PrimitiveNode,
} from '../define/primitive_module';

import { fromChildren, fromTextChildren } from './authored_fields';
import { buildJsxShim } from './jsx_shim';
import { brandedGroup } from './jsx_shim.fixtures';

describe('buildJsxShim', () => {
  it('fills a branded child field and types the child component from the schema', () => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      brandedGroup(
        fromChildren('item', z.array(z.object({ label: z.string() })))
      ),
    ]);
    const spec = convert(
      createElement(
        Root,
        null,
        createElement(
          Group,
          { title: 'Open' },
          createElement(Group.Item, { label: 'A' })
        )
      )
    );

    expect(spec.body).toEqual([
      {
        type: 'group',
        title: 'Open',
        items: [{ label: 'A' }],
      },
    ]);
  });

  it('fills a text field on a branded child from leftover children', () => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      brandedGroup(
        fromChildren(
          'item',
          z.array(z.object({ body: z.string(), title: z.string() })),
          {
            text: 'body',
          }
        )
      ),
    ]);
    const spec = convert(
      createElement(
        Root,
        null,
        createElement(
          Group,
          null,
          createElement(Group.Item, { title: 'Host' }, 'Owns routing.')
        )
      )
    );

    expect(spec.body).toEqual([
      {
        type: 'group',
        items: [{ title: 'Host', body: 'Owns routing.' }],
      },
    ]);
  });

  it('keeps an explicit branded prop ahead of children', () => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      brandedGroup(
        fromChildren('item', z.array(z.object({ label: z.string() })))
      ),
    ]);
    const spec = convert(
      createElement(
        Root,
        null,
        createElement(Group, { items: [{ label: 'Prop' }] }, 'ignored')
      )
    );

    expect(spec.body).toEqual([{ type: 'group', items: [{ label: 'Prop' }] }]);
  });

  it('converts elements in a branded prop, and rejects unbranded ones', () => {
    const {
      Composition: Root,
      Group,
      toComposition: convert,
    } = buildJsxShim([
      brandedGroup(
        fromChildren('item', z.array(z.object({ label: z.string() })))
      ),
    ]);
    const groupWith = (items: unknown) =>
      convert(
        createElement(
          Root,
          null,
          createElement(Group as ComponentType<{ items: unknown }>, { items })
        )
      ).body;
    const item = createElement(Group.Item, { label: 'A' });

    for (const items of [item, [item], createElement(Fragment, null, item)]) {
      expect(groupWith(items)).toEqual([
        { type: 'group', items: [{ label: 'A' }] },
      ]);
    }
    const custom = createElement(() => item);
    for (const items of [
      custom,
      [custom],
      createElement(Fragment, null, custom),
    ]) {
      expect(() => groupWith(items)).toThrow(
        expect.objectContaining({ code: 'EXPECTED_AUTHOR_COMPONENT' })
      );
    }
  });

  it('maps text children onto a branded string field', () => {
    const schema = z.object({
      type: z.literal('code'),
      code: fromTextChildren(z.string().min(1), { collapseWhitespace: false }),
    });
    const {
      Code,
      Composition: Root,
      toComposition: convert,
    } = buildJsxShim([{ type: 'code' as const, schema }]);
    const spec = convert(
      createElement(Root, null, createElement(Code, null, '\n  const x = 1;\n'))
    );

    expect(spec.body).toEqual([{ type: 'code', code: 'const x = 1;' }]);
  });

  it('splits sibling child elements across branded fields by type', () => {
    const schema = z.object({
      type: z.literal('closing'),
      links: fromChildren(
        'link',
        z.array(z.object({ label: z.string(), text: z.string() })),
        { text: 'text' }
      ),
      paths: fromChildren(
        'path',
        z.array(z.object({ title: z.string(), body: z.string() })).optional(),
        { text: 'body' }
      ),
    });
    const {
      Closing,
      Composition: Root,
      toComposition: convert,
    } = buildJsxShim([{ type: 'closing' as const, schema }]);

    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(
            Closing,
            null,
            createElement(Closing.Link, { label: 'Docs' }, 'example.com'),
            createElement(Closing.Path, { title: 'Start' }, 'Read the guide')
          )
        )
      ).body
    ).toEqual([
      {
        type: 'closing',
        links: [{ label: 'Docs', text: 'example.com' }],
        paths: [{ title: 'Start', body: 'Read the guide' }],
      },
    ]);
  });

  it('fills a branded child and leaves other elements in the child slot', () => {
    const schema = z.object({
      type: z.literal('frame'),
      footer: fromChildren(
        'footer',
        z.object({ brand: z.string() })
      ).optional(),
      body: z.array(z.object({ type: z.string() })).min(1),
    });
    const frame = {
      type: 'frame' as const,
      schema,
      children: (node: { body: PrimitiveNode[] }) =>
        node.body.map((item, index) => ({
          node: item,
          path: `body[${index}]`,
        })),
    };
    const {
      Composition: Root,
      Frame,
      Note,
      toComposition: convert,
    } = buildJsxShim([{ type: 'note' as const }, frame]);

    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(
            Frame,
            null,
            createElement(Note, { body: 'Hello' }),
            createElement(Frame.Footer, { brand: 'Ledger' })
          )
        )
      ).body
    ).toEqual([
      {
        type: 'frame',
        footer: { brand: 'Ledger' },
        body: [{ type: 'note', body: 'Hello' }],
      },
    ]);
    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(Frame, null, createElement(Note, { body: 'Hello' }))
        )
      ).body
    ).toEqual([{ type: 'frame', body: [{ type: 'note', body: 'Hello' }] }]);
  });

  it('rejects an element that matches no branded field or child slot', () => {
    const schema = z.object({
      type: z.literal('closing'),
      links: fromChildren('link', z.array(z.object({ label: z.string() }))),
    });
    const {
      Closing,
      Composition: Root,
      Note,
      toComposition: convert,
    } = buildJsxShim([
      { type: 'note' as const },
      { type: 'closing' as const, schema },
    ]);

    expect(() =>
      convert(
        createElement(
          Root,
          null,
          createElement(Closing, null, createElement(Note, { body: 'Nope' }))
        )
      )
    ).toThrow(expect.objectContaining({ code: 'AUTHOR_TYPE_MISMATCH' }));
  });

  it('rejects a stray element beside a filled branded field', () => {
    const schema = z.object({
      type: z.literal('closing'),
      links: fromChildren('link', z.array(z.object({ label: z.string() }))),
    });
    const {
      Closing,
      Composition: Root,
      Note,
      toComposition: convert,
    } = buildJsxShim([
      { type: 'note' as const },
      { type: 'closing' as const, schema },
    ]);

    expect(() =>
      convert(
        createElement(
          Root,
          null,
          createElement(
            Closing,
            null,
            createElement(Closing.Link, { label: 'Docs' }),
            createElement(Note, { body: 'Nope' })
          )
        )
      )
    ).toThrow(expect.objectContaining({ code: 'UNEXPECTED_CHILDREN' }));
  });

  it('keeps an explicitly empty children list as an empty array', () => {
    const schema = z.object({
      type: z.literal('closing'),
      links: fromChildren('link', z.array(z.object({ label: z.string() }))),
    });
    const {
      Closing,
      Composition: Root,
      toComposition: convert,
    } = buildJsxShim([{ type: 'closing' as const, schema }]);

    expect(
      convert(createElement(Root, null, createElement(Closing, null, []))).body
    ).toEqual([{ type: 'closing', links: [] }]);
  });

  it('empties a required list no child element fills, at any depth', () => {
    const tag = z.object({ label: z.string() });
    const schema = z.object({
      type: z.literal('closing'),
      links: fromChildren(
        'link',
        z.array(
          z.object({
            label: z.string(),
            tags: fromChildren('tag', z.array(tag)),
          })
        )
      ),
      badges: fromChildren('badge', z.array(tag)),
      notes: fromChildren('note', z.array(tag)).optional(),
    });
    const {
      Closing,
      Composition: Root,
      toComposition: convert,
    } = buildJsxShim([{ type: 'closing' as const, schema }]);

    expect(
      convert(createElement(Root, null, createElement(Closing))).body
    ).toEqual([{ type: 'closing', links: [], badges: [] }]);
    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(
            Closing,
            null,
            createElement(Closing.Link, { label: 'Docs' })
          )
        )
      ).body
    ).toEqual([
      { type: 'closing', links: [{ label: 'Docs', tags: [] }], badges: [] },
    ]);
  });

  it('ignores whitespace between branded children, but not text or a non-breaking space', () => {
    const schema = z.object({
      type: z.literal('closing'),
      links: fromChildren('link', z.array(z.object({ label: z.string() }))),
    });
    const {
      Closing,
      Composition: Root,
      toComposition: convert,
    } = buildJsxShim([{ type: 'closing' as const, schema }]);
    const closing = (gap: string) =>
      convert(
        createElement(
          Root,
          null,
          createElement(
            Closing,
            null,
            createElement(Closing.Link, { label: 'a' }),
            gap,
            createElement(Closing.Link, { label: 'b' })
          )
        )
      ).body;

    expect(closing(' ')).toEqual([
      { type: 'closing', links: [{ label: 'a' }, { label: 'b' }] },
    ]);
    for (const gap of ['x', String.fromCodePoint(0xa0)]) {
      expect(() => closing(gap)).toThrow(
        expect.objectContaining({ code: 'EXPECTED_JSX_ELEMENT' })
      );
    }
  });

  it('fills the one unbranded slot when children() also visits a branded field', () => {
    const node = z.object({ type: z.string() });
    const schema = z.object({
      type: z.literal('frame'),
      lead: fromChildren('lead', node).optional(),
      body: z.array(node),
    });
    const frame = {
      type: 'frame' as const,
      schema,
      children: (value: { lead?: PrimitiveNode; body: PrimitiveNode[] }) => [
        ...(value.lead ? [{ node: value.lead, path: 'lead' }] : []),
        ...value.body.map((item, index) => ({
          node: item,
          path: `body[${index}]`,
        })),
      ],
    };
    const {
      Composition: Root,
      Frame,
      Note,
      toComposition: convert,
    } = buildJsxShim([{ type: 'note' as const }, frame]);

    expectTypeOf<{ children: ReactNode }>().toExtend<
      Parameters<typeof Frame>[0]
    >();
    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(
            Frame,
            null,
            createElement(Frame.Lead, { type: 'note' }),
            createElement(Note, { body: 'Hello' })
          )
        )
      ).body
    ).toEqual([
      {
        type: 'frame',
        lead: { type: 'note' },
        body: [{ type: 'note', body: 'Hello' }],
      },
    ]);
  });

  it('throws when required text children are missing', () => {
    const schema = z.object({
      type: z.literal('code'),
      code: fromTextChildren(z.string().min(1)),
    });
    const {
      Code,
      Composition: Root,
      toComposition: convert,
    } = buildJsxShim([{ type: 'code' as const, schema }]);

    try {
      convert(createElement(Root, null, createElement(Code)));
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        name: 'IsomerError',
        code: 'MISSING_AUTHORED_TEXT',
      });
    }
  });
});

describe('recursive fromChildren', () => {
  it('nests items without looping the child signature', () => {
    let nested: z.ZodOptional<z.ZodArray<z.ZodType>> | undefined;
    const item = z.object({
      content: z.string(),
      get children(): z.ZodOptional<z.ZodArray<z.ZodType>> {
        nested ??= fromChildren(
          'listItem',
          z.array(item as z.ZodType).optional()
        ) as z.ZodOptional<z.ZodArray<z.ZodType>>;
        return nested;
      },
    });
    const {
      Composition: Root,
      List,
      toComposition: convert,
    } = buildJsxShim([
      {
        type: 'list' as const,
        schema: z.object({
          type: z.literal('list'),
          items: fromChildren('listItem', z.array(item).min(1)),
        }),
      },
    ]);

    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(
            List,
            null,
            createElement(
              List.ListItem,
              { content: 'Parent' },
              createElement(List.ListItem, { content: 'Child' })
            )
          )
        )
      ).body
    ).toEqual([
      {
        type: 'list',
        items: [{ content: 'Parent', children: [{ content: 'Child' }] }],
      },
    ]);
  });
});

describe('nested brands', () => {
  const statsPrimitive = () => {
    const deltaSchema = z.object({
      label: z.string(),
      tone: z.enum(['success', 'danger']),
    });
    const statSchema = z.object({
      label: z.string(),
      value: z.string(),
      delta: fromChildren('delta', deltaSchema, { text: 'label' }).optional(),
    });
    return {
      type: 'stats' as const,
      schema: z.object({
        type: z.literal('stats'),
        stats: fromChildren('stat', z.array(statSchema), { text: 'label' }),
      }),
    };
  };

  it('types a nested child component from its item schema', () => {
    const shim = buildJsxShim([statsPrimitive()]);

    expect(shim.Stats.Delta).toBeDefined();
    type DeltaProps = Parameters<typeof shim.Stats.Delta>[0];
    expectTypeOf(shim.Stats.Delta).not.toBeNever();
    expectTypeOf<{ tone: 'success' }>().toExtend<DeltaProps>();
    expectTypeOf<{ label: string }>().not.toExtend<DeltaProps>();
    expectTypeOf<DeltaProps['children']>().toEqualTypeOf<
      ReactNode | undefined
    >();
    expectTypeOf(shim.Stats.Stat).not.toBeNever();
  });

  it('types a primitive defined from a schema as precisely as a hand-built one', () => {
    const { schema } = statsPrimitive();
    const defined = definePrimitive({
      type: 'stats',
      schema: schema.omit({ type: true }),
      catalog: { purpose: 'p', useWhen: [], avoidWhen: [] },
      examples: [{ stats: [{ label: 'a', value: '1' }] }],
      renderers: { react: () => null, text: () => '', markdown: () => [] },
    });
    const shim = buildJsxShim([defined]);
    type DeltaProps = Parameters<typeof shim.Stats.Delta>[0];
    type StatsProps = Parameters<typeof shim.Stats>[0];

    expect(shim.Stats.Delta).toBeDefined();
    expectTypeOf<{ tone: 'success' }>().toExtend<DeltaProps>();
    expectTypeOf<{ label: string }>().not.toExtend<DeltaProps>();
    expectTypeOf<StatsProps>().not.toHaveProperty('type');
    expectTypeOf(shim.Stats.Stat).not.toBeNever();
  });

  it('finds nested components through a wrapped array brand', () => {
    const delta = z.object({ label: z.string() });
    const stat = z.object({
      label: z.string(),
      delta: fromChildren('delta', delta, { text: 'label' }).optional(),
    });
    const shim = buildJsxShim([
      {
        type: 'stats' as const,
        schema: z.object({
          type: z.literal('stats'),
          stats: fromChildren('stat', z.array(stat).optional(), {
            text: 'label',
          }),
        }),
      },
    ]);

    expect(shim.Stats.Delta).toBeDefined();
    expectTypeOf(shim.Stats.Delta).not.toBeNever();
  });

  it('types no nested components under a toItem brand, as it builds none', () => {
    const delta = z.object({ label: z.string() });
    const stat = z.object({
      label: z.string(),
      delta: fromChildren('delta', delta).optional(),
    });
    const shim = buildJsxShim([
      {
        type: 'stats' as const,
        schema: z.object({
          type: z.literal('stats'),
          stats: fromChildren('stat', z.array(stat), {
            toItem(props: { label: string }) {
              return props;
            },
          }),
        }),
      },
    ]);

    expect(shim.Stats.Stat).toBeDefined();
    expect('Delta' in shim.Stats).toBe(false);
    expectTypeOf<
      'Delta' extends keyof typeof shim.Stats ? true : false
    >().toEqualTypeOf<false>();
  });

  it('keeps the toItem brand when options with text are held in a variable', () => {
    const delta = z.object({ label: z.string() });
    const stat = z.object({
      label: z.string(),
      delta: fromChildren('delta', delta).optional(),
    });
    const options = {
      text: 'label' as const,
      toItem(props: { label: string }) {
        return props;
      },
    };
    const shim = buildJsxShim([
      {
        type: 'stats' as const,
        schema: z.object({
          type: z.literal('stats'),
          stats: fromChildren('stat', z.array(stat), options),
        }),
      },
    ]);

    expect('Delta' in shim.Stats).toBe(false);
    expectTypeOf<
      'Delta' extends keyof typeof shim.Stats ? true : false
    >().toEqualTypeOf<false>();
  });

  it('lets a required nested field come from child elements', () => {
    const delta = z.object({ label: z.string(), tone: z.string() });
    const stat = z.object({
      label: z.string(),
      value: z.string(),
      delta: fromChildren('delta', delta, { text: 'label' }),
    });
    const shim = buildJsxShim([
      {
        type: 'stats' as const,
        schema: z.object({
          type: z.literal('stats'),
          stats: fromChildren('stat', z.array(stat), { text: 'label' }),
        }),
      },
    ]);
    type StatProps = Parameters<typeof shim.Stats.Stat>[0];

    expect(shim.Stats.Stat).toBeDefined();
    expectTypeOf<{ value: string }>().toExtend<StatProps>();
    expectTypeOf<{ label: string }>().not.toExtend<StatProps>();
  });

  it('fills a single nested item and its owner text from mixed children', () => {
    const {
      Composition: Root,
      Stats,
      toComposition: convert,
    } = buildJsxShim([statsPrimitive()]);

    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(
            Stats,
            null,
            createElement(
              Stats.Stat,
              { value: '42' },
              'Tests',
              createElement(
                Stats.Delta,
                { tone: 'success' },
                '+12 since yesterday'
              )
            ),
            createElement(Stats.Stat, { value: '3' }, 'Flaky')
          )
        )
      ).body
    ).toEqual([
      {
        type: 'stats',
        stats: [
          {
            label: 'Tests',
            value: '42',
            delta: { label: '+12 since yesterday', tone: 'success' },
          },
          { label: 'Flaky', value: '3' },
        ],
      },
    ]);
  });

  it('throws on a second element for a single-item field', () => {
    const {
      Composition: Root,
      Stats,
      toComposition: convert,
    } = buildJsxShim([statsPrimitive()]);

    expect(() =>
      convert(
        createElement(
          Root,
          null,
          createElement(
            Stats,
            null,
            createElement(
              Stats.Stat,
              { value: '42' },
              'Tests',
              createElement(Stats.Delta, { tone: 'success' }, '+12'),
              createElement(Stats.Delta, { tone: 'danger' }, '-3')
            )
          )
        )
      )
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'UNEXPECTED_CHILDREN',
        message: '"delta" takes one <Stats.Delta>, not 2.',
      })
    );
  });

  it('throws on a nested element its item does not claim', () => {
    const {
      Composition: Root,
      OtherStats,
      Stats,
      toComposition: convert,
    } = buildJsxShim([
      statsPrimitive(),
      { ...statsPrimitive(), type: 'otherStats' as const },
    ]);
    const statWith = (props: object, delta: ReactNode) =>
      convert(
        createElement(
          Root,
          null,
          createElement(
            Stats,
            null,
            createElement(Stats.Stat, { value: '42', ...props }, 'Tests', delta)
          )
        )
      );

    expect(() =>
      statWith({}, createElement(OtherStats.Delta, { tone: 'success' }, '+12'))
    ).toThrow(
      expect.objectContaining({
        code: 'UNEXPECTED_CHILDREN',
        message: '<OtherStats.Delta> is not a child of <Stats.Stat>.',
      })
    );
    expect(() =>
      statWith(
        { delta: { label: '+1', tone: 'success' } },
        createElement(Stats.Delta, { tone: 'success' }, '+12')
      )
    ).toThrow(
      expect.objectContaining({
        code: 'UNEXPECTED_CHILDREN',
        message: '<Stats.Stat> already has its <Stats.Delta>.',
      })
    );
  });

  it('fills a top-level single-item field with one item', () => {
    const {
      Composition: Root,
      Callout,
      toComposition: convert,
    } = buildJsxShim([
      {
        type: 'callout' as const,
        schema: z.object({
          type: z.literal('callout'),
          icon: fromChildren('icon', z.object({ name: z.string() })),
        }),
      },
    ]);

    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(
            Callout,
            null,
            createElement(Callout.Icon, { name: 'bell' })
          )
        )
      ).body
    ).toEqual([{ type: 'callout', icon: { name: 'bell' } }]);
  });
});
