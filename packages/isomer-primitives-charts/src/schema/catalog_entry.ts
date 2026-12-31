/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  PrimitiveCatalogEntry,
  PrimitiveCatalogInput,
  PrimitiveExample,
  PrimitiveNode,
  z,
} from '@elastic/isomer-sdk/schema';

/**
 * A primitive's complete catalog entry, as `definePrimitive` would complete
 * it: `type` from its node schema, and `example` from the first example unless
 * the entry states its own. `./schema` exports it without a definition.
 */
export const catalogEntry = <TNode extends PrimitiveNode>(
  { shape }: { shape: { type: z.ZodLiteral<TNode['type']> } },
  { example, ...catalog }: PrimitiveCatalogInput<TNode>,
  [first]: readonly PrimitiveExample<TNode>[]
): PrimitiveCatalogEntry & { type: TNode['type']; example: TNode } => {
  const { value: type } = shape.type;
  return {
    ...catalog,
    type,
    example:
      example === undefined ? first!.node : ({ ...example, type } as TNode),
  };
};
