/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import {
  JsonPrefixScanner,
  readCompositionPrefix,
  readOpenContainer,
} from './incremental_reader';

const doc = {
  type: 'view',
  title: 'A "quoted" title \\ with \u00e9 and 😀',
  body: [
    { type: 'a', n: -1.5e3, ok: true, none: null, list: [] },
    { type: 'b', nested: { deep: [1, { x: '}]' }] }, empty: {} },
    { type: 'c', text: 'ends with an escaped quote \\"' },
  ],
  meta: { ariaLabel: 'late' },
};

describe('readCompositionPrefix', () => {
  it.each([
    ['pretty', JSON.stringify(doc, null, 2)],
    ['compact', JSON.stringify(doc)],
  ])(
    'reports only closed nodes, each equal to its final value, at every %s prefix',
    (_name, text) => {
      let seen = 0;
      for (let length = 0; length <= text.length; length += 1) {
        const read = readCompositionPrefix(text.slice(0, length));
        expect(read.error).toBeUndefined();
        expect(read.body).toEqual(doc.body.slice(0, read.body.length));
        expect(read.body.length).toBeGreaterThanOrEqual(seen);
        seen = read.body.length;
        expect(read.closed).toBe(length === text.length);
        for (const [key, value] of Object.entries(read.fields)) {
          expect(value).toEqual(doc[key as keyof typeof doc]);
        }
      }
      expect(seen).toBe(doc.body.length);
    }
  );

  it('does not report a node whose closing brace has not arrived', () => {
    const text = JSON.stringify(doc);
    const close = text.indexOf('"list":[]}') + '"list":[]'.length;
    expect(readCompositionPrefix(text.slice(0, close)).body).toEqual([]);
    expect(readCompositionPrefix(text.slice(0, close + 1)).body).toEqual([
      doc.body[0],
    ]);
  });

  it('holds back a trailing number, which more digits could extend', () => {
    expect(readCompositionPrefix('{"type":"view","n":12').fields).toEqual({
      type: 'view',
    });
    expect(readCompositionPrefix('{"type":"view","n":12,').fields).toEqual({
      type: 'view',
      n: 12,
    });
  });

  it('reads the same pushed in chunks as all at once', () => {
    const text = JSON.stringify(doc, null, 2);
    const scanner = new JsonPrefixScanner();
    for (let at = 0; at < text.length; at += 7) {
      scanner.push(text.slice(at, at + 7));
    }
    expect(readCompositionPrefix(scanner)).toEqual(readCompositionPrefix(text));
  });

  it.each([
    ['a trailing comma in an array', '{"body":[{"type":"a"},]'],
    ['a trailing comma in an object', '{"type":"view",}'],
    ['a bare word', '{"type":view}'],
    ['a malformed literal', '{"ok":tru,'],
  ])('reports %s', (_name, text) => {
    expect(readCompositionPrefix(text).error).toBeDefined();
  });
});

it('stops at text after the closed document, such as a code fence', () => {
  const scanner = new JsonPrefixScanner().push('{"type":"view"}\n```\n');
  expect(scanner.closed).toBe(true);
  expect(scanner.error).toBeUndefined();
  expect(scanner.trailingAt).toBe(16);
});

describe('readOpenContainer', () => {
  it('reads an open container one level down', () => {
    const text = JSON.stringify({
      type: 'view',
      body: [
        { type: 'frame', tone: 'page', body: [{ type: 'x' }, { type: 'y' }] },
      ],
    });
    const prefix = text.slice(0, text.indexOf('{"type":"y"'));
    const scanner = new JsonPrefixScanner().push(prefix);
    expect(readOpenContainer(scanner, ['body', 0], 'body')).toMatchObject({
      fields: { type: 'frame', tone: 'page' },
      items: [{ type: 'x' }],
    });
  });
});
