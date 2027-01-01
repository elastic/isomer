/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type PrimitiveCatalogEntry,
  primitiveCatalogEntry,
  type PrimitiveCatalogInput,
  type PrimitiveExample,
  type PrimitiveNode,
  type z,
} from '@elastic/isomer-sdk/schema';

/** {@link primitiveCatalogEntry} for a node schema, which states its `type`. */
export const catalogEntry = <TNode extends PrimitiveNode>(
  schema: z.ZodObject<{ type: z.ZodLiteral<TNode['type']> }>,
  catalog: PrimitiveCatalogInput<TNode>,
  examples: readonly PrimitiveExample<TNode>[]
): PrimitiveCatalogEntry & { type: TNode['type']; example: TNode } =>
  primitiveCatalogEntry({
    type: schema.shape.type.value,
    schema,
    catalog,
    examples,
  } as unknown as Parameters<
    typeof primitiveCatalogEntry
  >[0]) as PrimitiveCatalogEntry & {
    type: TNode['type'];
    example: TNode;
  };
