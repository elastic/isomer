/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement, type ReactElement, type ReactNode } from 'react';

import { IsomerError } from '../composition/error';
import type { PrimitiveNode } from '../define/primitive_module';

import { authorType } from './jsx';
import type { AuthorComposition, JsxShim } from './jsx_shim';

const ID_START = /[\p{ID_Start}_$]/u;
const ID_PART = /[\p{ID_Continue}$\u200C\u200D]/u;
const ATTRIBUTE_PART = /[-\p{ID_Continue}$\u200C\u200D]/u;
const DIGIT = /[0-9]/;
const NUMBER =
  /^(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|0[bB][01]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/;

/** The named references JSX decodes that a model is likely to write; any other `&…;` stays as written. */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: '\u00a0',
  quot: '"',
};

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
  0: '\0',
};

/** Decodes `&name;`, `&#n;`, and `&#xn;` as JSX text and attribute strings do. */
const decodeEntities = (text: string): string =>
  text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g,
    (whole, body: string) => {
      if (body.startsWith('#')) {
        const code =
          body[1] === 'x'
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10);
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      return ENTITIES[body] ?? whole;
    }
  );

/**
 * JSX text as the classic and automatic transforms read it: lines trimmed
 * where they meet a line break, blank lines dropped, and the rest joined by one
 * space.
 */
const cleanJsxText = (text: string): string => {
  const lines = text.split(/\r\n|\n|\r/);
  let lastNonEmpty = 0;
  lines.forEach((line, index) => {
    if (/[^ \t]/.test(line)) {
      lastNonEmpty = index;
    }
  });
  let result = '';
  lines.forEach((line, index) => {
    let trimmed = line.replace(/\t/g, ' ');
    if (index !== 0) {
      trimmed = trimmed.replace(/^[ ]+/, '');
    }
    if (index !== lines.length - 1) {
      trimmed = trimmed.replace(/[ ]+$/, '');
    }
    if (trimmed) {
      result += index === lastNonEmpty ? trimmed : `${trimmed} `;
    }
  });
  return result;
};

/** Sets `key` as an own property, so `__proto__` is data rather than a prototype. */
const define = (
  record: Record<string, unknown>,
  key: string,
  value: unknown
): void => {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};

/**
 * Reads JSX source as data: one `<Composition>` element of `shim`'s
 * components, built into elements and converted with `toComposition`. Nothing
 * in the source runs.
 *
 * Tags are `Composition`, the pack's components, and their members. Props are
 * strings, numbers, booleans, `null`, arrays, object literals, and elements;
 * children are text, elements, and `{…}` holding one of those. Anything else —
 * an identifier, a call, a spread, an `import`, a `${}` substitution — throws
 * `IsomerError` with code `INVALID_JSX_SOURCE` naming the line and column.
 * What the source holds is then `toComposition`'s to accept or refuse.
 */
export const parseCompositionJsx = <
  TNode extends PrimitiveNode = PrimitiveNode,
>(
  source: string,
  shim: JsxShim<TNode>
): AuthorComposition<TNode> => {
  let index = 0;

  const position = (offset: number): string => {
    const before = source.slice(0, offset).split(/\r\n|\n|\r/);
    return `line ${before.length}, column ${before.at(-1)!.length + 1}`;
  };

  const fail = (message: string, at = index): never => {
    throw new IsomerError(
      'INVALID_JSX_SOURCE',
      `${message} (${position(at)}).`
    );
  };

  const describe = (at = index): string => {
    if (at >= source.length) {
      return 'the end of the source';
    }
    const word = /^[\p{ID_Continue}$]+/u.exec(source.slice(at))?.[0];
    return JSON.stringify(word ?? source[at]);
  };

  const peek = (text: string): boolean => source.startsWith(text, index);

  const expect = (text: string, what = JSON.stringify(text)): void => {
    if (!peek(text)) {
      fail(`Expected ${what}, found ${describe()}`);
    }
    index += text.length;
  };

  /** Skips whitespace and line or block comments, where an expression or tag allows them. */
  const skip = (): void => {
    for (;;) {
      while (index < source.length && /\s/.test(source[index]!)) {
        index += 1;
      }
      const comment = source[index] === '/' ? source[index + 1] : undefined;
      if (comment === '/') {
        const end = source.slice(index).search(/\r|\n/);
        index = end === -1 ? source.length : index + end;
      } else if (comment === '*') {
        const end = source.slice(index + 2).search(/\*\//);
        if (end === -1) {
          fail('Unterminated comment');
        }
        index += end + 4;
      } else {
        return;
      }
    }
  };

  const readName = (part: RegExp): string => {
    const start = index;
    if (index >= source.length || !ID_START.test(source[index]!)) {
      fail(`Expected a name, found ${describe()}`);
    }
    index += source.codePointAt(index)! > 0xffff ? 2 : 1;
    while (index < source.length) {
      const character = String.fromCodePoint(source.codePointAt(index)!);
      if (!part.test(character)) {
        break;
      }
      index += character.length;
    }
    return source.slice(start, index);
  };

  const resolveTag = (path: readonly string[], at: number): unknown => {
    const tag = path.join('.');
    let scope: unknown = shim;
    for (const part of path) {
      const next =
        (typeof scope === 'function' ||
          (typeof scope === 'object' && scope !== null)) &&
        Object.hasOwn(scope, part)
          ? (scope as Record<string, unknown>)[part]
          : undefined;
      if (typeof next !== 'function' || !(authorType in next)) {
        return fail(`<${tag}> is not a component of this pack`, at);
      }
      scope = next;
    }
    return scope;
  };

  const readQuoted = (): string => {
    const quote = source[index]!;
    const start = index;
    index += 1;
    let value = '';
    for (;;) {
      if (index >= source.length) {
        return fail('Unterminated string', start);
      }
      const character = source[index]!;
      if (character === quote) {
        index += 1;
        return value;
      }
      if (character === '\n' || character === '\r') {
        return fail('Unterminated string', start);
      }
      if (character === '\\') {
        value += readEscape();
        continue;
      }
      value += character;
      index += 1;
    }
  };

  const readHex = (length: number): number => {
    const digits = source.slice(index, index + length);
    if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(digits)) {
      fail('Invalid escape sequence');
    }
    index += length;
    return Number.parseInt(digits, 16);
  };

  /** One escape sequence after a backslash, as a JavaScript string literal reads it. */
  const readEscape = (): string => {
    const start = index;
    index += 1;
    const character = source[index];
    if (character === undefined) {
      return fail('Unterminated string', start);
    }
    index += 1;
    if (character === '\r') {
      if (source[index] === '\n') {
        index += 1;
      }
      return '';
    }
    if (
      character === '\n' ||
      character === '\u2028' ||
      character === '\u2029'
    ) {
      return '';
    }
    if (character === '0' && DIGIT.test(source[index] ?? '')) {
      return fail('Octal escape sequences are not allowed', start);
    }
    if (/[1-9]/.test(character)) {
      return fail('Octal escape sequences are not allowed', start);
    }
    if (character in SIMPLE_ESCAPES) {
      return SIMPLE_ESCAPES[character]!;
    }
    if (character === 'x') {
      return String.fromCharCode(readHex(2));
    }
    if (character === 'u') {
      if (source[index] === '{') {
        index += 1;
        const end = source.indexOf('}', index);
        const digits = end === -1 ? '' : source.slice(index, end);
        const code = Number.parseInt(digits, 16);
        if (!/^[0-9a-fA-F]+$/.test(digits) || code > 0x10ffff) {
          return fail('Invalid escape sequence', start);
        }
        index = end + 1;
        return String.fromCodePoint(code);
      }
      return String.fromCharCode(readHex(4));
    }
    return character;
  };

  const readTemplate = (): string => {
    const start = index;
    index += 1;
    let value = '';
    for (;;) {
      if (index >= source.length) {
        return fail('Unterminated template literal', start);
      }
      const character = source[index]!;
      if (character === '`') {
        index += 1;
        return value;
      }
      if (peek('${')) {
        return fail('Template substitutions (${…}) are not allowed');
      }
      if (character === '\\') {
        value += readEscape();
        continue;
      }
      if (character === '\r') {
        value += '\n';
        index += source[index + 1] === '\n' ? 2 : 1;
        continue;
      }
      value += character;
      index += 1;
    }
  };

  const readNumber = (): number => {
    const match = NUMBER.exec(source.slice(index));
    if (!match) {
      return fail(`Expected a number, found ${describe()}`);
    }
    index += match[0].length;
    if (index < source.length && ID_PART.test(source[index]!)) {
      fail(`Unexpected ${describe()} after a number`);
    }
    return Number(match[0]);
  };

  const readArray = (): unknown[] => {
    expect('[');
    const items: unknown[] = [];
    for (;;) {
      skip();
      if (peek(']')) {
        index += 1;
        return items;
      }
      if (peek(',')) {
        fail('Array holes are not allowed');
      }
      if (peek('...')) {
        fail('Spreads are not allowed');
      }
      items.push(readValue());
      skip();
      if (peek(',')) {
        index += 1;
      } else if (!peek(']')) {
        fail(`Expected "," or "]", found ${describe()}`);
      }
    }
  };

  const readKey = (): string => {
    const character = source[index];
    if (character === '"' || character === "'") {
      return readQuoted();
    }
    if (character === '[') {
      index += 1;
      skip();
      const quote = source[index];
      if (quote !== '"' && quote !== "'") {
        fail('A computed key must be a string literal');
      }
      const key = readQuoted();
      skip();
      expect(']');
      return key;
    }
    if (character !== undefined && DIGIT.test(character)) {
      return String(readNumber());
    }
    return readName(ID_PART);
  };

  const readObject = (): Record<string, unknown> => {
    expect('{');
    const record: Record<string, unknown> = {};
    for (;;) {
      skip();
      if (peek('}')) {
        index += 1;
        return record;
      }
      if (peek('...')) {
        fail('Spreads are not allowed');
      }
      const keyStart = index;
      const computed = peek('[');
      const key = readKey();
      if (key === '__proto__' && !computed) {
        fail('Write a "__proto__" key as ["__proto__"]', keyStart);
      }
      skip();
      if (!peek(':')) {
        fail(
          `Expected ":" after key ${JSON.stringify(key)}, found ${describe()}`
        );
      }
      index += 1;
      skip();
      define(record, key, readValue());
      skip();
      if (peek(',')) {
        index += 1;
      } else if (!peek('}')) {
        fail(`Expected "," or "}", found ${describe()}`);
      }
    }
  };

  /** A literal, or an element, inside `{…}`. */
  const readValue = (): unknown => {
    skip();
    const character = source[index];
    if (character === '"' || character === "'") {
      return readQuoted();
    }
    if (character === '`') {
      return readTemplate();
    }
    if (character === '[') {
      return readArray();
    }
    if (character === '{') {
      return readObject();
    }
    if (character === '<') {
      return readElement();
    }
    if (character === '(') {
      index += 1;
      const value = readValue();
      skip();
      expect(')');
      return value;
    }
    if (character === '-') {
      index += 1;
      skip();
      return -readNumber();
    }
    if (
      character !== undefined &&
      (DIGIT.test(character) || character === '.')
    ) {
      return readNumber();
    }
    const start = index;
    const word = /^[\p{ID_Continue}$]+/u.exec(source.slice(index))?.[0];
    if (word === 'true' || word === 'false' || word === 'null') {
      index += word.length;
      if (index < source.length && ID_PART.test(source[index]!)) {
        index = start;
      } else {
        return word === 'null' ? null : word === 'true';
      }
    }
    if (word === 'import') {
      return fail('Imports are not allowed', start);
    }
    return fail(
      `Only literals and elements are allowed here, not ${describe(start)}`,
      start
    );
  };

  /** The value of `{…}` in a prop or a child; `empty` when it holds only comments. */
  const readContainer = ():
    { empty: true } | { empty: false; value: unknown } => {
    expect('{');
    skip();
    if (peek('}')) {
      index += 1;
      return { empty: true };
    }
    if (peek('...')) {
      fail('Spreads are not allowed');
    }
    const value = readValue();
    skip();
    expect('}');
    return { empty: false, value };
  };

  const readAttributeString = (): string => {
    const quote = source[index]!;
    const start = index;
    const end = source.indexOf(quote, index + 1);
    if (end === -1) {
      return fail('Unterminated attribute string', start);
    }
    index = end + 1;
    return decodeEntities(source.slice(start + 1, end));
  };

  const readChildren = (tag: string, tagStart: number): ReactNode[] => {
    const children: ReactNode[] = [];
    for (;;) {
      const textStart = index;
      while (index < source.length && !'<{'.includes(source[index]!)) {
        if (source[index] === '}' || source[index] === '>') {
          fail(
            `Unexpected ${JSON.stringify(source[index])} in JSX text; write it as {${JSON.stringify(source[index])}}`
          );
        }
        index += 1;
      }
      const text = cleanJsxText(decodeEntities(source.slice(textStart, index)));
      if (text) {
        children.push(text);
      }
      if (index >= source.length) {
        return fail(`<${tag}> is never closed`, tagStart);
      }
      if (peek('</')) {
        index += 2;
        skip();
        const closeStart = index;
        const closing = readTagName();
        if (closing !== tag) {
          fail(`Expected </${tag}>, found </${closing}>`, closeStart);
        }
        skip();
        expect('>');
        return children;
      }
      if (peek('<')) {
        children.push(readElement());
        continue;
      }
      const container = readContainer();
      if (!container.empty) {
        children.push(container.value as ReactNode);
      }
    }
  };

  const readTagName = (): string => {
    const parts = [readName(ID_PART)];
    while (peek('.')) {
      index += 1;
      parts.push(readName(ID_PART));
    }
    if (peek(':')) {
      fail('Namespaced tags are not allowed');
    }
    return parts.join('.');
  };

  const readElement = (): ReactElement => {
    const tagStart = index;
    expect('<');
    skip();
    if (peek('>')) {
      fail('Fragments are not allowed');
    }
    const nameStart = index;
    const tag = readTagName();
    const component = resolveTag(tag.split('.'), nameStart);
    const props: Record<string, unknown> = {};
    for (;;) {
      skip();
      if (peek('/>')) {
        index += 2;
        return createElement(
          component as Parameters<typeof createElement>[0],
          props
        );
      }
      if (peek('>')) {
        index += 1;
        const children = readChildren(tag, tagStart);
        return createElement(
          component as Parameters<typeof createElement>[0],
          props,
          ...children
        );
      }
      if (peek('{')) {
        fail('Spreads are not allowed');
      }
      const nameAt = index;
      const name = readName(ATTRIBUTE_PART);
      if (peek(':')) {
        fail('Namespaced attributes are not allowed');
      }
      if (name === '__proto__') {
        fail('"__proto__" cannot be an attribute', nameAt);
      }
      if (Object.hasOwn(props, name)) {
        fail(`Duplicate attribute ${JSON.stringify(name)}`, nameAt);
      }
      skip();
      if (!peek('=')) {
        define(props, name, true);
        continue;
      }
      index += 1;
      skip();
      const character = source[index];
      if (character === '"' || character === "'") {
        define(props, name, readAttributeString());
      } else if (character === '<') {
        define(props, name, readElement());
      } else if (character === '{') {
        const container = readContainer();
        if (container.empty) {
          fail(`Attribute ${JSON.stringify(name)} has an empty value`, nameAt);
        }
        define(props, name, (container as { value: unknown }).value);
      } else {
        fail(
          `Expected a value for ${JSON.stringify(name)}, found ${describe()}`
        );
      }
    }
  };

  skip();
  let parens = 0;
  while (peek('(')) {
    index += 1;
    parens += 1;
    skip();
  }
  if (!peek('<')) {
    fail(
      peek('import')
        ? 'Imports are not allowed'
        : `Expected <Composition>, found ${describe()}`
    );
  }
  const root = readElement();
  for (; parens > 0; parens -= 1) {
    skip();
    expect(')');
  }
  skip();
  if (peek(';')) {
    index += 1;
    skip();
  }
  if (index < source.length) {
    fail(`Unexpected ${describe()} after the root element`);
  }
  return shim.toComposition(
    root as Parameters<JsxShim<TNode>['toComposition']>[0]
  );
};
