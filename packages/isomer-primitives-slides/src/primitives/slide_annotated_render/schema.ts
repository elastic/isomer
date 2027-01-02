/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@elastic/isomer-sdk';
import { fromChildren } from '@elastic/isomer-sdk/author';
import type { ZodType } from 'zod';

import { lineText, wrappedText } from '../authored_text';
import { slideRenderPrimitive } from '../slide_render';
import type { SlideRenderNode } from '../slide_render/types';

const pinSchema = z
  .object({
    x: z
      .number()
      .min(0)
      .max(100)
      .describe(
        'Where the pin sits across the render, as a percentage from its left edge.'
      ),
    y: z
      .number()
      .min(0)
      .max(100)
      .describe(
        'Where the pin sits down the render, as a percentage from its top edge.'
      ),
    title: lineText().describe('The part the pin points at, in a few words.'),
    body: wrappedText().describe(
      'One short sentence on what that part does or why it matters. `code` and `**strong**` marks are allowed.'
    ),
  })
  .strict();

export type SlideAnnotatedRenderPin = z.infer<typeof pinSchema>;

/** Shared by `schema` and `schemaFor`; `render` is a node, so it takes `id` and `surfaces` like any other. */
export const buildSchema = <TRender extends ZodType<unknown>>(
  render: TRender
) =>
  z
    .object({
      render: render.describe(
        'The slideRender to annotate, usually on the `snapshot` surface. It fills the wider column; its caption sits above it.'
      ),
      pins: fromChildren(
        'pin',
        z
          .array(pinSchema)
          .min(1)
          .max(6)
          .describe(
            'One to six numbered pins, in the order the legend beside the render explains them.'
          ),
        { text: 'body' }
      ),
    })
    .strict();

/** Zod schema for {@link SlideAnnotatedRenderNode}. */
// Typed as the render node, not the built schema's input: that lets `id` and
// `surfaces` be `undefined`, which a `PrimitiveNode` does not.
export const schema = buildSchema(
  slideRenderPrimitive.schema as ZodType<SlideRenderNode, SlideRenderNode>
);
