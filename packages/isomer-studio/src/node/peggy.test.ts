/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment node

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { compilePeggy } from './peggy';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'isomer-studio-peggy-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('compilePeggy', () => {
  it.each([
    ['a syntax error', 'start = "a" (', 1, 14],
    ['an undefined rule', 'start = "a"\nnext = missing', 2, 8],
  ])('names the grammar and line of %s', (_kind, grammar, line, column) => {
    const path = join(root, 'grammar.peggy');
    writeFileSync(path, grammar);

    expect(() => compilePeggy(path, 'es')).toThrow(
      `--> ${path}:${line}:${column}`
    );
  });

  it('names a sibling config that is not JSON', () => {
    const path = join(root, 'grammar.peggy');
    writeFileSync(path, 'start = "a"');
    writeFileSync(`${path}.config.json`, '{ allowedStartRules');

    expect(() => compilePeggy(path, 'es')).toThrow(`${path}.config.json: `);
  });
});
