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

interface Frame {
  readonly plan: UrlFieldPlan;
  readonly value: unknown;
  readonly parent: Frame | undefined;
  // The key or index this value sits at in its parent.
  readonly slot: string | number;
  readonly optional: boolean;
  entered: boolean;
  dropped: boolean;
  changes: Map<string | number, unknown> | undefined;
  // This frame's node in a `BlockedHrefs` tree, once one is needed.
  blockedNode?: BlockedNode;
}

interface BlockedNode {
  blocked: boolean;
  children: Map<string | number, BlockedNode> | undefined;
}

/**
 * The navigation hrefs one sanitizing pass blocked, by their path from the
 * node. Paths share their prefixes, so recording and looking one up cost its
 * own depth, not the depth of every href above it.
 */
export class BlockedHrefs {
  /** @internal */
  readonly root: BlockedNode = { blocked: false, children: undefined };

  has(path: readonly (string | number)[]): boolean {
    let node: BlockedNode | undefined = this.root;
    for (const slot of path) {
      node = node.children?.get(slot);
      if (!node) {
        return false;
      }
    }
    return node.blocked;
  }
}

const childNode = (parent: BlockedNode, slot: string | number): BlockedNode => {
  parent.children ??= new Map();
  let node = parent.children.get(slot);
  if (!node) {
    node = { blocked: false, children: undefined };
    parent.children.set(slot, node);
  }
  return node;
};

// `frame`'s node under `root`, built upward from the nearest ancestor that
// already has one, without recursion, so each frame gets a node at most once.
const blockedNodeOf = (frame: Frame, root: BlockedNode): BlockedNode => {
  const missing: Frame[] = [];
  let cursor: Frame | undefined = frame;
  while (cursor?.parent && !cursor.blockedNode) {
    missing.push(cursor);
    cursor = cursor.parent;
  }
  let node = cursor?.blockedNode ?? root;
  for (let index = missing.length - 1; index >= 0; index -= 1) {
    const current = missing[index]!;
    node = childNode(node, current.slot);
    current.blockedNode = node;
  }
  return node;
};

// Hands `safe`, the sanitized form of `frame.value`, to the frame's parent.
const deliver = (frame: Frame, safe: unknown): void => {
  const { parent } = frame;
  if (!parent || parent.dropped) {
    return;
  }
  if (
    safe === DROP ||
    (safe === REMOVE && (parent.plan.kind === 'array' || !frame.optional))
  ) {
    parent.dropped = true;
  } else if (safe !== frame.value) {
    (parent.changes ??= new Map()).set(frame.slot, safe);
  }
};

// The children a container frame walks: each planned field or array item.
const childFrames = (frame: Frame): Frame[] => {
  const { plan, value } = frame;
  const child = (
    childPlan: UrlFieldPlan,
    slot: string | number,
    childValue: unknown,
    optional: boolean
  ): Frame => ({
    plan: childPlan,
    value: childValue,
    parent: frame,
    slot,
    optional,
    entered: false,
    dropped: false,
    changes: undefined,
  });
  if (plan.kind === 'array') {
    const { element } = plan;
    if (!element || !Array.isArray(value)) {
      return [];
    }
    const items = value as unknown[];
    const frames: Frame[] = [];
    for (let index = 0; index < items.length; index += 1) {
      frames.push(child(element, index, items[index], false));
    }
    return frames;
  }
  if (plan.kind === 'object' && isRecord(value)) {
    return plan.fields
      .filter(({ key }) => Object.hasOwn(value, key))
      .map(({ key, plan: field, optional }) =>
        child(field, key, value[key], optional)
      );
  }
  return [];
};

// The container `frame.value` with its children's changes applied, copied
// only when something changed.
const rebuilt = (frame: Frame): unknown => {
  const { value, changes } = frame;
  if (!changes) {
    return value;
  }
  if (Array.isArray(value)) {
    const next = [...(value as unknown[])];
    changes.forEach((safe, index) => {
      next[index as number] = safe;
    });
    return next;
  }
  const next = { ...(value as Record<string, unknown>) };
  changes.forEach((safe, key) => {
    if (safe === REMOVE) {
      delete next[key as string];
    } else {
      next[key as string] = safe;
    }
  });
  return next;
};

// Copy-on-write, so an untouched value comes back as the same reference.
// Walked with an explicit stack, since an unvalidated node may nest deeper
// than the call stack allows. Returns `REMOVE` or `DROP` in place of a value
// when sanitizing calls for it.
const apply = (
  plan: UrlFieldPlan,
  value: unknown,
  blocked?: BlockedHrefs
): unknown => {
  let result: unknown;
  const root: Frame = {
    plan,
    value,
    parent: undefined,
    slot: '',
    optional: false,
    entered: false,
    dropped: false,
    changes: undefined,
  };
  const finish = (frame: Frame, safe: unknown): void => {
    if (frame === root) {
      result = safe;
    } else {
      deliver(frame, safe);
    }
  };
  // The containers being walked, so a node that refers back to itself, which
  // cannot be checked all the way down, does not render.
  const open = new Set<unknown>();
  const stack: Frame[] = [root];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.parent?.dropped) {
      stack.pop();
      continue;
    }
    const current = frame.value;
    if (frame.entered) {
      stack.pop();
      open.delete(current);
      finish(frame, frame.dropped ? DROP : rebuilt(frame));
      continue;
    }
    if (current === undefined || current === null) {
      stack.pop();
      finish(frame, current);
      continue;
    }
    if (frame.plan.kind === 'url') {
      stack.pop();
      const { policy } = frame.plan;
      const safe =
        typeof current === 'string' ? SANITIZERS[policy](current) : null;
      if (blocked && policy === 'navigation' && safe === null) {
        blockedNodeOf(frame, blocked.root).blocked = true;
      }
      finish(frame, safe ?? (policy === 'navigation' ? BLOCKED_HREF : REMOVE));
      continue;
    }
    if (open.has(current)) {
      stack.pop();
      finish(frame, DROP);
      continue;
    }
    frame.entered = true;
    if (typeof current === 'object') {
      open.add(current);
    }
    const children = childFrames(frame);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]!);
    }
  }
  return result;
};

// Whether `a` and `b` hold the same values, compared by identity off the
// plan and by value along it, where sanitizing copies. Iterative for the same
// reason `apply` is.
const samePlanned = (plan: UrlFieldPlan, a: unknown, b: unknown): boolean => {
  const pending: [UrlFieldPlan | undefined, unknown, unknown][] = [
    [plan, a, b],
  ];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [current, left, right] = next;
    if (left === right) {
      continue;
    }
    if (
      current?.kind === 'array' &&
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length
    ) {
      const leftItems = left as unknown[];
      const rightItems = right as unknown[];
      for (let index = 0; index < leftItems.length; index += 1) {
        pending.push([current.element, leftItems[index], rightItems[index]]);
      }
      continue;
    }
    if (current?.kind === 'object' && isRecord(left) && isRecord(right)) {
      const keys = Object.keys(left);
      if (
        keys.length !== Object.keys(right).length ||
        !keys.every((key) => Object.hasOwn(right, key))
      ) {
        return false;
      }
      for (const key of keys) {
        pending.push([
          current.fields.find((field) => field.key === key)?.plan,
          left[key],
          right[key],
        ]);
      }
      continue;
    }
    return false;
  }
  return true;
};

/**
 * The sanitizer `schema`'s URL fields call for, or `undefined` when it has
 * none. A navigation href that fails becomes {@link BLOCKED_HREF}; an asset
 * URL that fails is removed when its field is optional, and otherwise drops
 * the node (`null`).
 */
export const urlFieldSanitizer = <TNode>(
  schema: ZodType
): ((node: TNode, blocked?: BlockedHrefs) => TNode | null) | undefined => {
  const plan = planFor(schema);
  if (!plan) {
    return undefined;
  }
  // The dispatcher sanitizes a node on every pass of a render, and a hook or
  // cache downstream may key on the result, so a node that sanitizes to the
  // same values as before gets the same copy back. Each call still checks
  // the node as it is now.
  const copies = new WeakMap<object, TNode>();
  return (node, blocked) => {
    const safe = apply(plan, node, blocked);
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
