/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ValidationError } from '@elastic/isomer-sdk';

import {
  JsonPrefixScanner,
  type PathSegment,
  readCompositionPrefix,
  readOpenContainer,
} from './incremental_reader';

/** The part of a runtime the replay validates with. */
export interface ReplayRuntime {
  validate(composition: never): {
    valid: boolean;
    errors: readonly ValidationError[];
  };
}

/** A whole-document check beyond `validate`, such as a frame's body rule. */
export type WholeCheck = (value: unknown) => readonly string[];

export interface ReplayOptions {
  runtime: ReplayRuntime;
  /** Container type to the array member holding its children, for streaming one level down. */
  containers: Readonly<Record<string, string>>;
  wholeCheck: WholeCheck;
  step?: number;
}

/** When one node became drawable, as a fraction of the answer's bytes. */
export interface NodeArrival {
  readonly type: string;
  /** Bytes received when the node's JSON closed. */
  readonly closedAt: number;
  readonly fraction: number;
  readonly validAlone: boolean;
  readonly errors: readonly string[];
}

/** One container, drawn while its children arrive. */
export interface NestedArrival {
  readonly type: string;
  readonly topLevelIndex: number;
  /** Fraction at which the shell with `k + 1` closed children first validated. */
  readonly children: readonly (number | undefined)[];
  /** Fraction at which the container itself closed. */
  readonly closedFraction: number;
  /** Errors a partial shell gave before it first validated. */
  readonly shellErrors: readonly string[];
}

export interface Replay {
  readonly id: string;
  readonly bytes: number;
  readonly steps: number;
  /** Fraction at which `title` was readable. */
  readonly titleFraction: number | undefined;
  readonly nodes: readonly NodeArrival[];
  readonly nested: readonly NestedArrival[];
  readonly closedFraction: number;
  /** Errors from validating the closed document, which nodes alone did not raise. */
  readonly wholeErrors: readonly string[];
  readonly wholeValid: boolean;
  readonly readerError?: string | undefined;
}

const message = ({ path, message: text }: ValidationError) =>
  path ? `${path}: ${text}` : text;

const validateNode = (runtime: ReplayRuntime, node: unknown) =>
  runtime.validate({ type: 'view', body: [node] } as never).errors.map(message);

/**
 * What a host would hand `surfaces.react.render` at each step that changed
 * what is drawable: closed root fields, every closed top-level node that
 * validated alone, and, with `nested`, the open container's closed fields and
 * children when that shell validates. A closed node keeps one object across
 * steps, as a host would, so only the open shell is new each time.
 */
export const drawableStates = (
  answer: string,
  {
    runtime,
    containers,
    step = 64,
    nested,
  }: Omit<ReplayOptions, 'wholeCheck'> & { nested: boolean }
): Record<string, unknown>[] => {
  const bytes = new TextEncoder().encode(answer);
  const jsonStart = answer.indexOf('{');
  const scanner = new JsonPrefixScanner();
  const closedNodes: unknown[] = [];
  const states: Record<string, unknown>[] = [];
  let fed = 0;
  let last = '';
  for (let at = Math.min(step, bytes.length); ;) {
    const text = new TextDecoder().decode(bytes.subarray(0, at), {
      stream: true,
    });
    if (text.length > jsonStart && !scanner.closed) {
      scanner.push(text.slice(Math.max(jsonStart, fed)));
      fed = text.length;
    }
    const read = readCompositionPrefix(scanner);
    for (let i = closedNodes.length; i < read.body.length; i += 1) {
      closedNodes.push(read.body[i]);
    }
    const body = closedNodes.filter(
      (node) => validateNode(runtime, node).length === 0
    );
    const openPath: PathSegment[] = ['body', read.body.length];
    const openType = scanner.valueAt([...openPath, 'type']);
    const list =
      typeof openType === 'string' ? containers[openType] : undefined;
    if (nested && !read.closed && list !== undefined) {
      const { fields, items } = readOpenContainer(scanner, openPath, list);
      const shell = { ...fields, [list]: items };
      if (items.length > 0 && validateNode(runtime, shell).length === 0) {
        body.push(shell);
      }
    }
    const signature = JSON.stringify(body);
    if (body.length > 0 && signature !== last) {
      last = signature;
      states.push({ ...read.fields, type: 'view', body });
    }
    if (at === bytes.length) {
      return states;
    }
    at = Math.min(at + step, bytes.length);
  }
};

/**
 * Replays `answer` as a growing prefix, `step` bytes at a time, and records
 * when each top-level node, and each child of an open container, becomes
 * drawable: closed, and valid on its own.
 */
export const replayAnswer = (
  id: string,
  answer: string,
  { runtime, containers, wholeCheck, step = 64 }: ReplayOptions
): Replay => {
  const bytes = new TextEncoder().encode(answer);
  const total = bytes.length;
  const jsonStart = answer.indexOf('{');
  const scanner = new JsonPrefixScanner();
  let fed = 0;
  let decodedLength = 0;
  let titleFraction: number | undefined;
  const nodes: NodeArrival[] = [];
  const nested = new Map<
    number,
    {
      type: string;
      children: (number | undefined)[];
      closedFraction: number;
      shellErrors: string[];
    }
  >();
  let steps = 0;
  let closedAt = total;
  for (let at = Math.min(step, total); ; at = Math.min(at + step, total)) {
    steps += 1;
    const text = new TextDecoder().decode(bytes.subarray(0, at), {
      stream: true,
    });
    decodedLength = text.length;
    if (decodedLength > jsonStart && !scanner.closed && !scanner.error) {
      scanner.push(text.slice(Math.max(jsonStart, fed)));
      fed = decodedLength;
    }
    const fraction = at / total;
    const read = readCompositionPrefix(scanner);
    if (titleFraction === undefined && read.fields.title !== undefined) {
      titleFraction = fraction;
    }
    for (let i = nodes.length; i < read.body.length; i += 1) {
      const node = read.body[i] as { type?: unknown };
      const errors = validateNode(runtime, node);
      nodes.push({
        type: String(node.type),
        closedAt: at,
        fraction,
        validAlone: errors.length === 0,
        errors,
      });
      const open = nested.get(i);
      if (open) {
        open.closedFraction = fraction;
      }
    }
    const openIndex = read.body.length;
    const openPath: PathSegment[] = ['body', openIndex];
    const openType = scanner.valueAt([...openPath, 'type']);
    const list =
      typeof openType === 'string' ? containers[openType] : undefined;
    if (!read.closed && list !== undefined) {
      const { fields, items } = readOpenContainer(scanner, openPath, list);
      const entry = nested.get(openIndex) ?? {
        type: openType as string,
        children: [],
        closedFraction: 1,
        shellErrors: [],
      };
      nested.set(openIndex, entry);
      if (items.length > 0 && entry.children[items.length - 1] === undefined) {
        const errors = validateNode(runtime, { ...fields, [list]: items });
        if (errors.length === 0) {
          for (let k = 0; k < items.length; k += 1) {
            entry.children[k] ??= fraction;
          }
        } else if (entry.shellErrors.length === 0) {
          entry.shellErrors.push(...errors);
        }
      }
    }
    if (scanner.closed && closedAt === total) {
      closedAt = at;
    }
    if (at === total) {
      break;
    }
  }
  const final = scanner.closed ? scanner.valueAt([]) : undefined;
  const whole =
    final === undefined
      ? { valid: false, errors: [] as readonly ValidationError[] }
      : runtime.validate(final as never);
  const wholeErrors = [
    ...whole.errors.map(message),
    ...(final === undefined ? [] : wholeCheck(final)),
  ];
  return {
    id,
    bytes: total,
    steps,
    titleFraction,
    nodes,
    nested: [...nested.entries()].map(([topLevelIndex, entry]) => ({
      topLevelIndex,
      ...entry,
    })),
    closedFraction: closedAt / total,
    wholeErrors,
    wholeValid: final !== undefined && wholeErrors.length === 0,
    readerError: scanner.error?.message,
  };
};
