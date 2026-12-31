/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type DefinedPrimitive,
  definePrimitiveFor,
  type PrimitiveInput,
  type PrimitiveSchema,
} from '@elastic/isomer-sdk';

import type { ChartsPackTypes } from '../render';

const defineChartsPrimitive = definePrimitiveFor<ChartsPackTypes>();

/**
 * `definePrimitive` bound to this pack's types. The node type renderers
 * receive is derived from `type` and `schema`, `grid` included.
 */
export const definePrimitive = <
  const TType extends string,
  TSchema extends PrimitiveSchema,
>(
  definition: PrimitiveInput<TType, TSchema, ChartsPackTypes>
): DefinedPrimitive<TType, TSchema, ChartsPackTypes> =>
  defineChartsPrimitive<TType, TSchema>(definition);
