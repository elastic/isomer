/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { fromChildren } from './authored_fields';
import { buildJsxShim } from './jsx_shim';
import { brandedGroup } from './jsx_shim.fixtures';

describe('buildJsxShim', () => {
  it('lets two primitives share a member name with different shapes', () => {
    const shim = buildJsxShim([
      brandedGroup(
        fromChildren('item', z.array(z.object({ label: z.string() })))
      ),
      {
        type: 'other' as const,
        schema: z.object({
          type: z.literal('other'),
          items: fromChildren('item', z.array(z.object({ name: z.string() }))),
        }),
      },
    ]);
    const { Composition: Root, Group, Other, toComposition: convert } = shim;
    expectTypeOf<{ label: string }>().toExtend<
      Parameters<typeof Group.Item>[0]
    >();
    expectTypeOf<{ label: string }>().not.toExtend<
      Parameters<typeof Other.Item>[0]
    >();
    expect(
      convert(
        createElement(
          Root,
          null,
          createElement(Group, null, createElement(Group.Item, { label: 'A' })),
          createElement(Other, null, createElement(Other.Item, { name: 'B' }))
        )
      ).body
    ).toEqual([
      { type: 'group', items: [{ label: 'A' }] },
      { type: 'other', items: [{ name: 'B' }] },
    ]);
    expect(() =>
      convert(
        createElement(
          Root,
          null,
          createElement(Group, null, createElement(Other.Item, { name: 'B' }))
        )
      )
    ).toThrow(
      expect.objectContaining({
        code: 'AUTHOR_TYPE_MISMATCH',
        message: 'Expected <Group.Item> but received <Other.Item>.',
      })
    );
  });

  it('throws when two fields in one primitive tree share a member name', () => {
    const entry = z.object({
      label: z.string(),
      items: fromChildren('item', z.array(z.object({ name: z.string() }))),
    });
    expect(() =>
      buildJsxShim([
        {
          type: 'group' as const,
          schema: z.object({
            type: z.literal('group'),
            entries: fromChildren('entry', z.array(entry)),
            items: fromChildren('item', z.array(z.object({ id: z.string() }))),
          }),
        },
      ])
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'DUPLICATE_AUTHORED_CHILD',
        message: 'buildJsxShim: "items" and "items" both become <Group.Item>',
      })
    );
  });

  it('throws when one item schema becomes one member with different text', () => {
    const tag = z.object({ name: z.string(), note: z.string().optional() });
    const entry = z.object({
      tags: fromChildren('tag', z.array(tag), { text: 'note' }).optional(),
    });
    expect(() =>
      buildJsxShim([
        {
          type: 'group' as const,
          schema: z.object({
            type: z.literal('group'),
            entries: fromChildren('entry', z.array(entry)),
            tags: fromChildren('tag', z.array(tag), { text: 'name' }),
          }),
        },
      ])
    ).toThrow(
      expect.objectContaining({
        code: 'DUPLICATE_AUTHORED_CHILD',
        message: 'buildJsxShim: "tags" and "tags" both become <Group.Tag>',
      })
    );
  });

  it('throws when a member shares its type with a primitive', () => {
    expect(() =>
      buildJsxShim([
        { type: 'group.Item' },
        brandedGroup(
          fromChildren('item', z.array(z.object({ label: z.string() })))
        ),
      ])
    ).toThrow(
      expect.objectContaining({
        code: 'DUPLICATE_PRIMITIVE_TYPE',
        message:
          'buildJsxShim: the primitive "group.Item" and the member Item of "group" share the type "group.Item"',
      })
    );
  });

  it('throws when members of two primitives share a type', () => {
    const items = (name: string) =>
      fromChildren(name, z.array(z.object({ label: z.string() })));
    expect(() =>
      buildJsxShim([
        brandedGroup(items('sub.Item')),
        { ...brandedGroup(items('item')), type: 'group.Sub' as const },
      ])
    ).toThrow(
      expect.objectContaining({
        code: 'DUPLICATE_PRIMITIVE_TYPE',
        message:
          'buildJsxShim: the member Sub.Item of "group" and the member Item of "group.Sub" share the type "group.Sub.Item"',
      })
    );
  });

  it('throws when two types become the same component name', () => {
    expect(() =>
      buildJsxShim([{ type: 'slideStat' }, { type: 'SlideStat' }])
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'DUPLICATE_PRIMITIVE_TYPE',
        message:
          'buildJsxShim: "slideStat" and "SlideStat" both become the component SlideStat',
      })
    );
    expect(() => buildJsxShim([{ type: 'composition' }])).toThrow(
      expect.objectContaining({ code: 'DUPLICATE_PRIMITIVE_TYPE' })
    );
    expect(() =>
      buildJsxShim([
        { type: 'Item' },
        brandedGroup(
          fromChildren('item', z.array(z.object({ label: z.string() })))
        ),
      ])
    ).not.toThrow();
  });
});
