/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ZodType } from 'zod';

import {
  zodArrayElement,
  zodLazyGetter,
  zodNestedSchemas,
  zodObjectShape,
  zodRewriteMethod,
} from './zod_introspect';

/** A schema layer that can parse to a value other than its input. */
export interface SchemaRewrite {
  /** The field the layer sits on, as `items[].label`; empty for the schema itself. */
  readonly path: string;
  /** How the layer was declared: `.default()`, `.transform()`, `z.coerce`, …. */
  readonly method: string;
}

const fieldPath = (path: string, key: string): string =>
  path === '' ? key : `${path}.${key}`;

/**
 * The first layer of `schema` whose parse output can differ from its input,
 * or `undefined`. The walk does not enter a schema in `stops`, which is how a
 * container's child slots are left to the primitives that fill them, nor a
 * `z.lazy` whose getter throws, as one does while its target is still being
 * declared.
 */
export const findSchemaRewrite = (
  schema: ZodType,
  stops: ReadonlySet<unknown> = new Set()
): SchemaRewrite | undefined => {
  const seen = new Set<ZodType>();
  const visit = (current: ZodType, path: string): SchemaRewrite | undefined => {
    if (stops.has(current) || seen.has(current)) {
      return undefined;
    }
    seen.add(current);
    const method = zodRewriteMethod(current);
    if (method) {
      return { path, method };
    }
    const getter = zodLazyGetter(current);
    if (getter) {
      let target: ZodType;
      try {
        target = getter();
      } catch {
        return undefined;
      }
      return visit(target, path);
    }
    const shape = zodObjectShape(current);
    const element = zodArrayElement(current);
    const nested: [ZodType, string][] = shape
      ? Object.entries(shape).map(([key, field]) => [
          field,
          fieldPath(path, key),
        ])
      : element
        ? [[element, `${path}[]`]]
        : [];
    const held = new Set(nested.map(([child]) => child));
    for (const child of zodNestedSchemas(current)) {
      if (!held.has(child)) {
        nested.push([child, path]);
      }
    }
    for (const [child, childPath] of nested) {
      const found = visit(child, childPath);
      if (found) {
        return found;
      }
    }
    return undefined;
  };
  return visit(schema, '');
};
