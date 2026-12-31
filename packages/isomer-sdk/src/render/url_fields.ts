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
import { MAX_INPUT_DEPTH } from '../validate/input_budget';
import {
  BLOCKED_HREF,
  sanitizeAssetUrl,
  sanitizeNavigationHref,
  type UrlPolicy,
  urlPolicyOf,
} from '../validate/url';

interface UrlFieldEntry {
  readonly key: string;
  readonly plan: UrlFieldPlan;
  readonly optional: boolean;
}

// Object and array plans are shared per schema, and filled in after they are
// created, so a schema that refers back to itself through a getter gets a plan
// that refers back to itself.
type UrlFieldPlan =
  | { readonly kind: 'url'; readonly policy: UrlPolicy }
  | { readonly kind: 'object'; fields: UrlFieldEntry[] }
  | { readonly kind: 'array'; element: UrlFieldPlan | undefined };

// Wrappers under which a removed field is still a valid shape.
const ABSENT_OK = new Set(['optional', 'default', 'prefault']);
const WRAPPERS = new Set([
  'optional',
  'default',
  'prefault',
  'nonoptional',
  'nullable',
  'readonly',
  'catch',
]);

// The outermost of `optional`, `default`, `prefault` and `nonoptional`
// decides whether the field may be absent.
const unwrapField = (
  schema: ZodType
):
  | { schema: ZodType; optional: boolean }
  | { policy: UrlPolicy; optional: boolean } => {
  let current = schema;
  let optional: boolean | undefined;
  for (;;) {
    const policy = urlPolicyOf(current);
    if (policy) {
      return { policy, optional: optional ?? false };
    }
    const type = zodDefType(current);
    const inner =
      type !== undefined && WRAPPERS.has(type)
        ? unwrapZodOnce(current, WRAPPERS)
        : undefined;
    if (!inner) {
      return { schema: current, optional: optional ?? false };
    }
    if (optional === undefined && ABSENT_OK.has(type!)) {
      optional = true;
    } else if (optional === undefined && type === 'nonoptional') {
      optional = false;
    }
    current = inner;
  }
};

const planOf = (
  schema: ZodType,
  plans: Map<ZodType, UrlFieldPlan | null>
): UrlFieldPlan | undefined => {
  const unwrapped = unwrapField(schema);
  if ('policy' in unwrapped) {
    return { kind: 'url', policy: unwrapped.policy };
  }
  const current = unwrapped.schema;
  if (plans.has(current)) {
    return plans.get(current) ?? undefined;
  }
  const element = zodArrayElement(current);
  if (element) {
    const plan: UrlFieldPlan = { kind: 'array', element: undefined };
    plans.set(current, plan);
    plan.element = planOf(element, plans);
    return plan;
  }
  const shape = zodObjectShape(current);
  if (!shape) {
    plans.set(current, null);
    return undefined;
  }
  const plan: UrlFieldPlan = { kind: 'object', fields: [] };
  plans.set(current, plan);
  for (const [key, field] of Object.entries(shape)) {
    const inner = planOf(field, plans);
    if (inner) {
      plan.fields.push({
        key,
        plan: inner,
        optional: unwrapField(field).optional,
      });
    }
  }
  return plan;
};

// Removes every branch that reaches no URL field, so a schema with none gets
// no sanitizer and a walk enters only branches that can hold one.
const prune = (root: UrlFieldPlan): boolean => {
  const all = new Set<UrlFieldPlan>();
  const collect = (plan: UrlFieldPlan): void => {
    if (all.has(plan)) {
      return;
    }
    all.add(plan);
    if (plan.kind === 'array' && plan.element) {
      collect(plan.element);
    } else if (plan.kind === 'object') {
      plan.fields.forEach((field) => collect(field.plan));
    }
  };
  collect(root);
  const reaches = new Set<UrlFieldPlan>(
    [...all].filter((plan) => plan.kind === 'url')
  );
  for (let changed = true; changed;) {
    changed = false;
    for (const plan of all) {
      if (
        !reaches.has(plan) &&
        ((plan.kind === 'array' &&
          plan.element !== undefined &&
          reaches.has(plan.element)) ||
          (plan.kind === 'object' &&
            plan.fields.some((field) => reaches.has(field.plan))))
      ) {
        reaches.add(plan);
        changed = true;
      }
    }
  }
  for (const plan of all) {
    if (plan.kind === 'object') {
      plan.fields = plan.fields.filter((field) => reaches.has(field.plan));
    }
  }
  return reaches.has(root);
};

/**
 * Where URL fields sit in `schema`, through wrappers, arrays, nested and
 * recursive objects, or `undefined` when it holds none. Unions, records and
 * lazy schemas, such as a container's child slot, are not entered: each child
 * is a node its own definition sanitizes.
 */
const planFor = (schema: ZodType): UrlFieldPlan | undefined => {
  const plan = planOf(schema, new Map());
  return plan && prune(plan) ? plan : undefined;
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
const apply = (
  plan: UrlFieldPlan,
  value: unknown,
  path: object[] = []
): unknown => {
  if (value === undefined || value === null) {
    return value;
  }
  // An unvalidated node that nests past the input budget, or refers back to
  // itself, cannot be checked all the way down, so it does not render.
  if (
    plan.kind !== 'url' &&
    typeof value === 'object' &&
    (path.length >= MAX_INPUT_DEPTH || path.includes(value))
  ) {
    return DROP;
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
        const safe = plan.element
          ? apply(plan.element, item, [...path, items])
          : item;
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
        const safe = apply(field, value[key], [...path, value]);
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
// Whether `a` and `b` hold the same values, compared by identity off the
// plan and by value along it, where sanitizing copies.
const samePlanned = (
  plan: UrlFieldPlan | undefined,
  a: unknown,
  b: unknown
): boolean => {
  if (a === b) {
    return true;
  }
  if (plan?.kind === 'array' && Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length &&
      a.every((item, index) => samePlanned(plan.element, item, b[index]))
    );
  }
  if (plan?.kind === 'object' && isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(
        (key) =>
          Object.hasOwn(b, key) &&
          samePlanned(
            plan.fields.find((field) => field.key === key)?.plan,
            a[key],
            b[key]
          )
      )
    );
  }
  return false;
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
  const plan = planFor(schema);
  if (!plan) {
    return undefined;
  }
  // The dispatcher sanitizes a node on every pass of a render, and a hook or
  // cache downstream may key on the result, so a node that sanitizes to the
  // same values as before gets the same copy back. Each call still checks
  // the node as it is now.
  const copies = new WeakMap<object, TNode>();
  return (node) => {
    const safe = apply(plan, node);
    if (safe === DROP || safe === REMOVE) {
      return null;
    }
    if (safe === node || typeof node !== 'object' || node === null) {
      return safe as TNode;
    }
    const previous = copies.get(node);
    if (previous !== undefined && samePlanned(plan, previous, safe)) {
      return previous;
    }
    copies.set(node, safe as TNode);
    return safe as TNode;
  };
};
