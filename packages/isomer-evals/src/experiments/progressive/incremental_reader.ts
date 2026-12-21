/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Scratch incremental reader for elastic/isomer#680. Reads a growing prefix of
 * a composition's JSON and reports only values whose text has closed: an
 * unfinished value is never parsed, padded, or guessed at.
 */

export type PathSegment = string | number;

/** A value whose JSON text closed at `end` (exclusive). */
export interface CompletedValue {
  readonly path: readonly PathSegment[];
  readonly start: number;
  readonly end: number;
}

interface Frame {
  readonly kind: 'object' | 'array';
  readonly start: number;
  readonly path: readonly PathSegment[];
  key: string | undefined;
  index: number;
  empty: boolean;
}

type Mode = 'value' | 'key' | 'colon' | 'after' | 'string' | 'scalar' | 'done';

const WHITESPACE = new Set([' ', '\t', '\n', '\r']);
const SCALAR_START = /[-0-9tfn]/;
const SCALAR_PART = /[-+.0-9a-zA-Z]/;

/** A resumable scanner: `push` text as it arrives, read what has closed. */
export class JsonPrefixScanner {
  private text = '';
  private pos = 0;
  private readonly stack: Frame[] = [];
  private mode: Mode = 'value';
  private stringIsKey = false;
  private escape = false;
  private tokenStart = 0;
  private readonly done: CompletedValue[] = [];
  private failure: { offset: number; message: string } | undefined;
  private trailing: number | undefined;

  push(chunk: string): this {
    this.text += chunk;
    while (
      this.failure === undefined &&
      this.trailing === undefined &&
      this.pos < this.text.length
    ) {
      if (this.step(this.text[this.pos]!, this.pos)) {
        this.pos += 1;
      }
    }
    return this;
  }

  get source(): string {
    return this.text;
  }

  get completed(): readonly CompletedValue[] {
    return this.done;
  }

  get closed(): boolean {
    return this.mode === 'done';
  }

  /** Where non-whitespace text after the closed document begins, such as a closing code fence. Not read. */
  get trailingAt(): number | undefined {
    return this.trailing;
  }

  get error(): { offset: number; message: string } | undefined {
    return this.failure;
  }

  /** The parsed value at `path`, or `undefined` while its text is open. */
  valueAt(path: readonly PathSegment[]): unknown {
    const found = this.done.find((value) => samePath(value.path, path));
    return found === undefined ? undefined : this.parse(found);
  }

  parse({ start, end }: CompletedValue): unknown {
    return JSON.parse(this.text.slice(start, end));
  }

  private fail(offset: number, message: string): false {
    this.failure = { offset, message };
    return false;
  }

  private valuePath(): readonly PathSegment[] {
    const top = this.stack.at(-1);
    if (top === undefined) {
      return [];
    }
    return [...top.path, top.kind === 'object' ? top.key! : top.index];
  }

  private complete(start: number, end: number, path = this.valuePath()) {
    this.done.push({ path, start, end });
    this.mode = this.stack.length === 0 ? 'done' : 'after';
  }

  private open(kind: Frame['kind'], at: number) {
    const top = this.stack.at(-1);
    if (top) {
      top.empty = false;
    }
    this.stack.push({
      kind,
      start: at,
      path: this.valuePath(),
      key: undefined,
      index: 0,
      empty: true,
    });
    this.mode = kind === 'object' ? 'key' : 'value';
  }

  private close(at: number) {
    const frame = this.stack.pop()!;
    this.complete(frame.start, at + 1, frame.path);
  }

  /** Handles one character; `false` re-reads it in the new mode. */
  private step(c: string, at: number): boolean {
    const top = this.stack.at(-1);
    switch (this.mode) {
      case 'string':
        if (this.escape) {
          this.escape = false;
        } else if (c === '\\') {
          this.escape = true;
        } else if (c === '"') {
          const end = at + 1;
          if (this.stringIsKey) {
            top!.key = JSON.parse(
              this.text.slice(this.tokenStart, end)
            ) as string;
            this.mode = 'colon';
          } else {
            this.complete(this.tokenStart, end);
          }
        }
        return true;
      case 'scalar':
        if (SCALAR_PART.test(c)) {
          return true;
        }
        try {
          JSON.parse(this.text.slice(this.tokenStart, at));
        } catch {
          return this.fail(this.tokenStart, 'malformed literal');
        }
        this.complete(this.tokenStart, at);
        return false;
      default:
        break;
    }
    if (WHITESPACE.has(c)) {
      return true;
    }
    switch (this.mode) {
      case 'value':
        if (c === ']' && top?.kind === 'array' && top.empty) {
          this.close(at);
        } else if (c === '{') {
          this.open('object', at);
        } else if (c === '[') {
          this.open('array', at);
        } else if (c === '"' || SCALAR_START.test(c)) {
          if (top) {
            top.empty = false;
          }
          this.tokenStart = at;
          this.stringIsKey = false;
          this.mode = c === '"' ? 'string' : 'scalar';
        } else {
          return this.fail(at, `unexpected ${JSON.stringify(c)}`);
        }
        return true;
      case 'key':
        if (c === '}' && top!.empty) {
          this.close(at);
        } else if (c === '"') {
          top!.empty = false;
          this.tokenStart = at;
          this.stringIsKey = true;
          this.mode = 'string';
        } else {
          return this.fail(at, `expected a key, got ${JSON.stringify(c)}`);
        }
        return true;
      case 'colon':
        if (c !== ':') {
          return this.fail(at, `expected ":", got ${JSON.stringify(c)}`);
        }
        this.mode = 'value';
        return true;
      case 'after':
        if (c === ',') {
          if (top!.kind === 'object') {
            this.mode = 'key';
          } else {
            top!.index += 1;
            this.mode = 'value';
          }
        } else if (
          (c === '}' && top!.kind === 'object') ||
          (c === ']' && top!.kind === 'array')
        ) {
          this.close(at);
        } else {
          return this.fail(at, `unexpected ${JSON.stringify(c)}`);
        }
        return true;
      case 'done':
        this.trailing = at;
        return false;
      default:
        return true;
    }
  }
}

const samePath = (a: readonly PathSegment[], b: readonly PathSegment[]) =>
  a.length === b.length && a.every((segment, i) => segment === b[i]);

const isChildOf = (
  value: CompletedValue,
  parent: readonly PathSegment[]
): boolean =>
  value.path.length === parent.length + 1 &&
  parent.every((segment, i) => segment === value.path[i]);

/** What a prefix of a composition's JSON says so far. */
export interface PartialComposition {
  /** Root members other than `body` whose values have closed. */
  readonly fields: Readonly<Record<string, unknown>>;
  /** Top-level body nodes whose JSON has closed, in order. */
  readonly body: readonly unknown[];
  /** Where each of `body` closed in the scanned text. */
  readonly bodyEnds: readonly number[];
  /** The root object has closed. */
  readonly closed: boolean;
  readonly error?: { offset: number; message: string } | undefined;
}

/** The closed members of the object at `path`, and the closed elements of its array member `list`. */
export const readOpenContainer = (
  scanner: JsonPrefixScanner,
  path: readonly PathSegment[],
  list: string
): {
  fields: Record<string, unknown>;
  items: unknown[];
  itemEnds: number[];
} => {
  const fields: Record<string, unknown> = {};
  const items: unknown[] = [];
  const itemEnds: number[] = [];
  const listPath = [...path, list];
  for (const value of scanner.completed) {
    if (isChildOf(value, path) && value.path.at(-1) !== list) {
      fields[value.path.at(-1) as string] = scanner.parse(value);
    } else if (isChildOf(value, listPath)) {
      items.push(scanner.parse(value));
      itemEnds.push(value.end);
    }
  }
  return { fields, items, itemEnds };
};

/** Reads one prefix of a composition's JSON. */
export const readCompositionPrefix = (
  prefix: string | JsonPrefixScanner
): PartialComposition => {
  const scanner =
    typeof prefix === 'string' ? new JsonPrefixScanner().push(prefix) : prefix;
  const { fields, items, itemEnds } = readOpenContainer(scanner, [], 'body');
  return {
    fields,
    body: items,
    bodyEnds: itemEnds,
    closed: scanner.closed,
    error: scanner.error,
  };
};
