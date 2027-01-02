/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Pack-bound `definePrimitive`: this pack's theme and render context, so each
// primitive names only its `type` and schema.

import {
  type DefinedPrimitive,
  definePrimitiveFor,
  type PrimitiveInput,
  type PrimitiveSchema,
  z,
} from '@elastic/isomer-sdk';
import type { ZodType } from 'zod';

import type { SlidePackTypes } from '../render/context';

import { statedRefine } from './cross_field';
import { recordDefinition } from './pack_walk';

const defineSlidePrimitive = definePrimitiveFor<SlidePackTypes>();

/** Defines a primitive in this pack. */
export const definePrimitive = <
  const TType extends string,
  TSchema extends PrimitiveSchema,
>(
  definition: PrimitiveInput<TType, TSchema, SlidePackTypes>
): DefinedPrimitive<TType, TSchema, SlidePackTypes> => {
  const primitive = defineSlidePrimitive<TType, TSchema>(definition);
  recordDefinition(primitive);
  return primitive;
};

const isFrame = (node: unknown): boolean =>
  typeof node === 'object' &&
  node !== null &&
  (node as { type?: unknown }).type === 'slideFrame';

/** The runtime's body-node union minus `slideFrame`, which never nests. */
export const contentNode = (bodyNodeSchema: ZodType<unknown>) =>
  bodyNodeSchema.check(
    statedRefine((node) => !isFrame(node), {
      error: 'a slideFrame cannot sit inside another node; frames never nest',
      rule: 'never a slideFrame',
    })
  );

/** {@link contentNode}s in place of `unresolvedBodyNodeSchema`, described as `field` is. */
export const bodyNodes = (
  bodyNodeSchema: ZodType<unknown>,
  { description }: { description?: string }
) => {
  const slot = z.array(contentNode(bodyNodeSchema)).min(1);
  return description === undefined ? slot : slot.describe(description);
};
