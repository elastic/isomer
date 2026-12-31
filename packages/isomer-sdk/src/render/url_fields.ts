/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The render-time layer of URL trust, derived from the schema: the dispatcher
// sanitizes every field a primitive declares with `navigationHref()` or
// `assetUrl()` before its own `sanitize` hook runs. See `docs/sdk/url-trust.md`.

import type { ZodType } from 'zod';

import {
  unwrapZodOnce,
  zodArrayElement,
  zodDefType,
  zodObjectShape,
} from '../define/zod_introspect';
import {
  BLOCKED_HREF,
  sanitizeAssetUrl,
  sanitizeNavigationHref,
  type UrlPolicy,
  urlPolicyOf,
} from '../validate/url';

type UrlFieldPlan =
  | { readonly kind: 'url'; readonly policy: UrlPolicy }
  | {
      readonly kind: 'object';
      readonly fields: readonly {
        readonly key: string;
        readonly plan: UrlFieldPlan;
        readonly optional: boolean;
      }[];
    }
  | { readonly kind: 'array'; readonly element: UrlFieldPlan };

// Wrappers under which a removed field is still a valid shape.
const ABSENT_OK = new Set(['optional', 'default']);
const WRAPPERS = new Set(['optional', 'default', 'nullable', 'readonly']);

/**
 * Where URL fields sit in `schema`, through wrappers, arrays and nested
 * objects, or `undefined` when it holds none. Unions, records and lazy
 * schemas, such as a container's child slot, are not entered: each child is a
 * node its own definition sanitizes.
 */
const planFor = (
  schema: ZodType,
  visiting: Set<ZodType>
): { plan: UrlFieldPlan; optional: boolean } | undefined => {
  let current: ZodType | undefined = schema;
  let optional = false;
  while (current) {
    const policy = urlPolicyOf(current);
    if (policy) {
      return { plan: { kind: 'url', policy }, optional };
    }
    const type = zodDefType(current);
    if (type === undefined || !WRAPPERS.has(type)) {
      break;
    }
    optional ||= ABSENT_OK.has(type);
    current = unwrapZodOnce(current, WRAPPERS);
  }
  if (!current || visiting.has(current)) {
    return undefined;
  }
  visiting.add(current);
  try {
    const element = zodArrayElement(current);
    if (element) {
      const inner = planFor(element, visiting);
      return (
        inner && { plan: { kind: 'array', element: inner.plan }, optional }
      );
    }
    const shape = zodObjectShape(current);
    if (!shape) {
      return undefined;
    }
    const fields = Object.entries(shape).flatMap(([key, field]) => {
      const inner = planFor(field, visiting);
      return inner ? [{ key, ...inner }] : [];
    });
    return fields.length > 0
      ? { plan: { kind: 'object', fields }, optional }
      : undefined;
  } finally {
    visiting.delete(current);
  }
};

// An asset that failed: the enclosing object removes the field when it may be
// absent, and drops the node otherwise.
const REMOVE = Symbol.for('elastic.isomer.url_field.remove');
// The node cannot render.
const DROP = Symbol.for('elastic.isomer.url_field.drop');

const SANITIZERS: Readonly<Record<UrlPolicy, (url: string) => string | null>> =
  {
    navigation: sanitizeNavigationHref,
    asset: sanitizeAssetUrl,
  };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Copy-on-write, so an untouched value comes back as the same reference.
// Returns `REMOVE` or `DROP` in place of a value when sanitizing calls for it.
const apply = (plan: UrlFieldPlan, value: unknown): unknown => {
  if (value === undefined || value === null) {
    return value;
  }
  switch (plan.kind) {
    case 'url': {
      const safe =
        typeof value === 'string' ? SANITIZERS[plan.policy](value) : null;
      if (safe !== null) {
        return safe;
      }
      return plan.policy === 'navigation' ? BLOCKED_HREF : REMOVE;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        return value;
      }
      const items = value as unknown[];
      let next: unknown[] | undefined;
      for (const [index, item] of items.entries()) {
        const safe = apply(plan.element, item);
        if (safe === REMOVE || safe === DROP) {
          return DROP;
        }
        if (safe !== item) {
          next ??= [...items];
          next[index] = safe;
        }
      }
      return next ?? items;
    }
    case 'object': {
      if (!isRecord(value)) {
        return value;
      }
      let next: Record<string, unknown> | undefined;
      for (const { key, plan: field, optional } of plan.fields) {
        if (!Object.hasOwn(value, key)) {
          continue;
        }
        const safe = apply(field, value[key]);
        if (safe === DROP || (safe === REMOVE && !optional)) {
          return DROP;
        }
        if (safe === REMOVE) {
          next ??= { ...value };
          delete next[key];
        } else if (safe !== value[key]) {
          next ??= { ...value };
          next[key] = safe;
        }
      }
      return next ?? value;
    }
  }
};

/**
 * The sanitizer `schema`'s URL fields call for, or `undefined` when it has
 * none. A navigation href that fails becomes {@link BLOCKED_HREF}; an asset
 * URL that fails is removed when its field is optional, and otherwise drops
 * the node (`null`).
 */
export const urlFieldSanitizer = <TNode>(
  schema: ZodType
): ((node: TNode) => TNode | null) | undefined => {
  const planned = planFor(schema, new Set());
  if (!planned) {
    return undefined;
  }
  const { plan } = planned;
  // The dispatcher sanitizes a node on every pass of a render, and a hook or
  // cache downstream may key on the result, so each node gets one copy.
  const results = new WeakMap<object, TNode | null>();
  return (node) => {
    if (typeof node !== 'object' || node === null) {
      return node;
    }
    if (results.has(node)) {
      return results.get(node)!;
    }
    const safe = apply(plan, node);
    const result = safe === DROP || safe === REMOVE ? null : (safe as TNode);
    results.set(node, result);
    return result;
  };
};
