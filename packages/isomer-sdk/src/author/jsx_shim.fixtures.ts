/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from 'zod';

import type { PrimitiveNode } from '../define/primitive_module';

/** A leaf and three containers for `buildJsxShim`, each filling its child slots through `children()`. */
export const primitives = [
  { type: 'note' as const },
  {
    type: 'stack' as const,
    children: (node: { items: PrimitiveNode[] }) =>
      node.items.map((item, index) => ({
        node: item,
        path: `items[${index}]`,
      })),
  },
  {
    type: 'frame' as const,
    children: (node: { body: PrimitiveNode[] }) =>
      node.body.map((item, index) => ({
        node: item,
        path: `body[${index}]`,
      })),
  },
  {
    type: 'split' as const,
    children: (node: { left: PrimitiveNode[]; right: PrimitiveNode[] }) => [
      ...node.left.map((item, index) => ({
        node: item,
        path: `left[${index}]`,
      })),
      ...node.right.map((item, index) => ({
        node: item,
        path: `right[${index}]`,
      })),
    ],
  },
] as const;

/** A `group` primitive whose `items` field is the given schema. */
export const brandedGroup = <TSchema extends z.ZodType>(items: TSchema) => ({
  type: 'group' as const,
  schema: z.object({
    type: z.literal('group'),
    title: z.string().optional(),
    items,
  }),
});
