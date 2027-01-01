/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, type ZodObject, type ZodType } from 'zod';

import type { ChildNodeRef } from '../composition/body_node_base';
import { IsomerError } from '../composition/error';
import type { PrimitiveNode } from '../composition/node';

import { requiredString } from './zod_helpers';
import {
  markZodDef,
  rebuildZodSchema,
  unwrapZodOnce,
  ZOD_WRAPPER_TYPES,
  zodArrayElement,
  zodChecks,
  zodDefHasMark,
  zodDefType,
  zodNestedSchemas,
  zodObjectCatchall,
  zodObjectShape,
} from './zod_introspect';

/**
 * The child slot in a container's standalone schema, where no body-node union
 * is available.
 *
 * Deliberately permissive rather than `z.unknown()`: it still rejects a child
 * that is not a node at all, which is the error worth catching without an
 * inventory. Anything that depends on *which* types are legal — the validator,
 * the parser, the JSON Schema projection — goes through `schemaFor` and sees
 * the real union.
 */
export const unresolvedBodyNodeSchema = z.looseObject({
  type: requiredString('must be a non-empty string'),
});

// `Symbol.for`, so a schema built by another copy of the SDK is still a slot.
const CHILD_NODE = Symbol.for('elastic.isomer.child_node');

/** What {@link childNode} returns: a schema whose value is any body node. */
export type ChildNodeSchema = ZodType<PrimitiveNode, PrimitiveNode>;

/**
 * A child slot: any body node of whichever runtime the container lands in.
 *
 * Standalone it validates as {@link unresolvedBodyNodeSchema}. `definePrimitive`
 * finds each one in a container's schema and derives `schemaFor`, with the slot
 * replaced by the composition's union, and `children`, in schema field order.
 * A check on the slot (`childNode().check(…)`) and its description carry over
 * to the union.
 */
export const childNode = (): ChildNodeSchema =>
  markZodDef(unresolvedBodyNodeSchema, CHILD_NODE) as ChildNodeSchema;

/** Whether `schema` is a {@link childNode} slot. */
export const isChildNodeSchema = (schema: unknown): boolean =>
  zodDefHasMark(schema, CHILD_NODE);

/** A container's slots, read from its schema once at definition. */
export interface DerivedChildSlots {
  /** The schema with every slot replaced by `bodyNodeSchema`. */
  schemaFor: (bodyNodeSchema: ZodType<unknown>) => ZodObject;
  /** Every nested node under a slot, in schema field order. */
  children: (node: unknown) => SlotRef[];
}

/** A {@link ChildNodeRef} whose node is known to be an object. */
type SlotRef = ChildNodeRef & { node: PrimitiveNode };

interface SlotPlan {
  kind: 'node' | 'array' | 'object';
  rebuild: (bodyNodeSchema: ZodType<unknown>) => ZodType;
  collect: (value: unknown, path: string, out: SlotRef[]) => void;
}

// One dotted step `mapCompositionNodes` can rewrite.
const FIELD_NAME = /^[A-Za-z_$][\w$]*$/;

const containsChildNode = (schema: ZodType, seen: Set<ZodType>): boolean => {
  if (seen.has(schema)) {
    return false;
  }
  seen.add(schema);
  if (isChildNodeSchema(schema)) {
    return true;
  }
  try {
    return zodNestedSchemas(schema).some((nested) =>
      containsChildNode(nested, seen)
    );
  } catch {
    // A lazy schema whose target does not exist yet at definition.
    return false;
  }
};

const nodePlan = (slot: ZodType): SlotPlan => {
  const checks = zodChecks(slot) as z.core.$ZodCheck<unknown>[];
  const { description } = slot;
  return {
    kind: 'node',
    rebuild: (bodyNodeSchema) => {
      const checked =
        checks.length > 0 ? bodyNodeSchema.check(...checks) : bodyNodeSchema;
      return description === undefined
        ? checked
        : checked.describe(description);
    },
    collect: (value, path, out) => {
      if (typeof value === 'object' && value !== null) {
        out.push({ node: value as PrimitiveNode, path });
      }
    },
  };
};

const planSlots = (
  type: string,
  schema: ZodType,
  where: string,
  ancestors: Set<ZodType>
): SlotPlan | undefined => {
  if (isChildNodeSchema(schema)) {
    return nodePlan(schema);
  }
  // A schema that recurses through a getter field: fine without a slot, but a
  // slot in it would need a path per depth.
  if (ancestors.has(schema)) {
    if (containsChildNode(schema, new Set())) {
      throw unsupportedSlot(type, where, 'a schema that contains itself');
    }
    return undefined;
  }
  ancestors.add(schema);
  try {
    return planCompound(type, schema, where, ancestors);
  } finally {
    ancestors.delete(schema);
  }
};

const planCompound = (
  type: string,
  schema: ZodType,
  where: string,
  ancestors: Set<ZodType>
): SlotPlan | undefined => {
  const defType = zodDefType(schema);
  const inner = unwrapZodOnce(schema, ZOD_WRAPPER_TYPES);
  if (inner) {
    const plan = planSlots(type, inner, where, ancestors);
    return (
      plan && {
        kind: plan.kind,
        rebuild: (bodyNodeSchema) =>
          rebuildZodSchema(schema, { innerType: plan.rebuild(bodyNodeSchema) }),
        collect: plan.collect,
      }
    );
  }
  if (defType === 'array') {
    const element = zodArrayElement(schema)!;
    const plan = planSlots(type, element, `${where}[]`, ancestors);
    if (!plan) {
      return undefined;
    }
    if (plan.kind === 'array') {
      throw unsupportedSlot(
        type,
        `${where}[]`,
        'an array directly in an array'
      );
    }
    return {
      kind: 'array',
      rebuild: (bodyNodeSchema) =>
        rebuildZodSchema(schema, { element: plan.rebuild(bodyNodeSchema) }),
      collect: (value, path, out) => {
        if (Array.isArray(value)) {
          value.forEach((item, index) =>
            plan.collect(item, `${path}[${index}]`, out)
          );
        }
      },
    };
  }
  if (defType === 'object') {
    return planObject(type, schema, where, ancestors);
  }
  if (containsChildNode(schema, new Set())) {
    throw unsupportedSlot(type, where, `a ${defType ?? 'non-Zod'} schema`);
  }
  return undefined;
};

const planObject = (
  type: string,
  schema: ZodType,
  where: string,
  ancestors: Set<ZodType>
): SlotPlan | undefined => {
  const shape = zodObjectShape(schema) ?? {};
  const fields: [string, SlotPlan][] = [];
  for (const [key, field] of Object.entries(shape)) {
    const fieldWhere = where === '' ? key : `${where}.${key}`;
    const plan = planSlots(type, field, fieldWhere, ancestors);
    if (!plan) {
      continue;
    }
    if (!FIELD_NAME.test(key)) {
      throw unsupportedSlot(
        type,
        fieldWhere,
        'a field name a path cannot hold'
      );
    }
    fields.push([key, plan]);
  }
  const catchall = zodObjectCatchall(schema);
  if (catchall && containsChildNode(catchall, new Set())) {
    throw unsupportedSlot(type, where || 'the catchall', 'an object catchall');
  }
  if (fields.length === 0) {
    return undefined;
  }
  return {
    kind: 'object',
    rebuild: (bodyNodeSchema) =>
      rebuildZodSchema(schema, {
        shape: {
          ...shape,
          ...Object.fromEntries(
            fields.map(([key, plan]) => [key, plan.rebuild(bodyNodeSchema)])
          ),
        },
      }),
    collect: (value, path, out) => {
      if (typeof value !== 'object' || value === null) {
        return;
      }
      const record = value as Record<string, unknown>;
      for (const [key, plan] of fields) {
        plan.collect(record[key], path === '' ? key : `${path}.${key}`, out);
      }
    },
  };
};

const unsupportedSlot = (
  type: string,
  where: string,
  shape: string
): IsomerError =>
  new IsomerError(
    'UNSUPPORTED_CHILD_SLOT',
    `definePrimitive: "${type}" has a childNode() at "${where}" under ${shape}, which schemaFor and children cannot be derived through; write schemaFor and children by hand`
  );

/**
 * The `schemaFor` and `children` a container's {@link childNode} slots imply,
 * or `undefined` when its schema has none. Throws `UNSUPPORTED_CHILD_SLOT` for
 * a slot under a shape the walk cannot rebuild, such as a union or a record.
 */
export const deriveChildSlots = (
  type: string,
  schema: ZodObject
): DerivedChildSlots | undefined => {
  const plan = planObject(type, schema, '', new Set([schema]));
  if (!plan) {
    return undefined;
  }
  return {
    schemaFor: (bodyNodeSchema) => plan.rebuild(bodyNodeSchema) as ZodObject,
    children: (node) => {
      const out: SlotRef[] = [];
      plan.collect(node, '', out);
      return out;
    },
  };
};
