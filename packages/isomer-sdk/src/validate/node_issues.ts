/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { core } from 'zod';

import {
  type ChildNodeWalker,
  createChildNodeWalker,
} from '../composition/body_node_base';
import type { ValidationError } from '../composition/validation_error';
import type { AnyPrimitiveDefinition } from '../define/primitive_module';
import { declaredFieldsNote, formatZodIssue } from '../define/zod_format';

/**
 * The raw `type` of each node `walk` reaches from `roots`, keyed by the node itself.
 * The input has failed a schema, so a node whose children cannot be walked adds none.
 */
const nodeTypesOf = (
  roots: readonly unknown[],
  walk: ChildNodeWalker
): Map<object, unknown> => {
  const types = new Map<object, unknown>();
  const visit = (node: unknown): void => {
    if (typeof node !== 'object' || node === null || types.has(node)) {
      return;
    }
    types.set(node, (node as { type?: unknown }).type);
    let children: ReturnType<ChildNodeWalker>;
    try {
      children = walk(node);
    } catch {
      return;
    }
    children.forEach(({ node: child }) => visit(child));
  };
  roots.forEach(visit);
  return types;
};

/**
 * Builds the formatter that converts Zod issues with {@link formatZodIssue},
 * each error naming the innermost node its path lands in when that node's type
 * is known, and an unknown key on a node appending {@link declaredFieldsNote}.
 * Issue paths index into `value`; nodes are those `walk` reaches from `roots`.
 */
export const createNodeIssueFormatter = (
  definitions: readonly AnyPrimitiveDefinition[]
): ((
  value: unknown,
  roots: readonly unknown[],
  issues: ReadonlyArray<core.$ZodIssue>,
  basePath?: string
) => ValidationError[]) => {
  const walk = createChildNodeWalker(definitions);
  const fieldNotes = new Map(
    definitions.map(({ type, schema }) => [type, declaredFieldsNote(schema)])
  );
  const knownType = (type: unknown): string | undefined =>
    typeof type === 'string' && fieldNotes.has(type) ? type : undefined;
  return (value, roots, issues, basePath = '') => {
    const nodes = nodeTypesOf(roots, walk);
    // The innermost node's known type along `segments`, and whether the path ends on a node of that type.
    const nodeTypeAt = (
      segments: readonly PropertyKey[]
    ): { nodeType: string | undefined; atNode: boolean } => {
      let current: unknown = value;
      let nodeType: string | undefined;
      let atNode = false;
      for (let index = 0; ; index += 1) {
        const isNode =
          typeof current === 'object' && current !== null && nodes.has(current);
        if (isNode) {
          nodeType = knownType(nodes.get(current as object));
        }
        if (index === segments.length) {
          atNode = isNode;
          break;
        }
        if (typeof current !== 'object' || current === null) {
          break;
        }
        current = (current as Record<PropertyKey, unknown>)[segments[index]!];
      }
      return { nodeType, atNode };
    };
    return issues.map((issue) => {
      const error = formatZodIssue(issue, basePath);
      const { nodeType, atNode } = nodeTypeAt(issue.path);
      if (nodeType === undefined) {
        return error;
      }
      const message =
        issue.code === 'unrecognized_keys' && atNode
          ? `${error.message}; ${fieldNotes.get(nodeType)}`
          : error.message;
      return { ...error, message, nodeType };
    });
  };
};
