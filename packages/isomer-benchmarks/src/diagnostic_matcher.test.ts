/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';
const { createDiagnosticMatcher } = createRequire(import.meta.url)(
  '../cli/diagnostic_matcher.cjs'
) as {
  createDiagnosticMatcher: (
    patterns: { message: string; compatible: boolean }[]
  ) => (message: string) => { found: boolean; compatible: boolean };
};

describe('diagnostic matching', () => {
  it('finds literal failures inside arbitrary context', () => {
    const match = createDiagnosticMatcher([
      { message: 'missing [backend].* (new)', compatible: true },
    ]);
    expect(match('Could not load (missing [backend].* (new))')).toEqual({
      found: true,
      compatible: true,
    });
    expect(match('missing backendAAA new')).toEqual({
      found: false,
      compatible: false,
    });
  });
  it('inherits compatible suffix matches', () => {
    const match = createDiagnosticMatcher([
      { message: 'she', compatible: false },
      { message: 'he', compatible: true },
      { message: 'hers', compatible: false },
    ]);
    expect(match('ushers')).toEqual({ found: true, compatible: true });
  });
  it('distinguishes incompatible matches and keeps looking for compatible ones', () => {
    const match = createDiagnosticMatcher([
      { message: 'old backend', compatible: false },
      { message: 'new backend', compatible: true },
    ]);
    expect(match('old backend')).toEqual({ found: true, compatible: false });
    expect(match('old backend then new backend')).toEqual({
      found: true,
      compatible: true,
    });
  });
  it('matches non-ASCII paths and ignores empty patterns', () => {
    const match = createDiagnosticMatcher([
      { message: '', compatible: true },
      { message: 'café/📈/new', compatible: true },
    ]);
    expect(match('no backend')).toEqual({ found: false, compatible: false });
    expect(match('could not load café/📈/new')).toEqual({
      found: true,
      compatible: true,
    });
  });
  it('handles many patterns and long unrelated diagnostics', () => {
    const match = createDiagnosticMatcher(
      Array.from({ length: 2000 }, (_, index) => ({
        message: `missing ${index}`,
        compatible: index % 2 === 0,
      }))
    );
    const noise = 'using fallback\n'.repeat(10000);
    expect(match(noise)).toEqual({ found: false, compatible: false });
    expect(match(`${noise}missing 1998`)).toEqual({
      found: true,
      compatible: true,
    });
  });
});
