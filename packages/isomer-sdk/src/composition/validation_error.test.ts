/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import {
  CompositionValidationError,
  formatValidationErrors,
  isCompositionValidationError,
  MAX_REPORTED_ERRORS,
  type ValidationError,
} from './validation_error';

const findings = (count: number): ValidationError[] =>
  Array.from({ length: count }, (_, index) => ({
    path: `body[${index}].type`,
    message: 'must be one of: a, b',
  }));

describe('formatValidationErrors', () => {
  it('prints every finding up to the cap', () => {
    expect(formatValidationErrors(findings(MAX_REPORTED_ERRORS))).toEqual(
      findings(MAX_REPORTED_ERRORS).map(
        ({ path, message }) => `${path} ${message}`
      )
    );
  });

  it('counts the findings past the cap in one last line', () => {
    const lines = formatValidationErrors(findings(9_000));
    expect(lines).toHaveLength(MAX_REPORTED_ERRORS + 1);
    expect(lines[MAX_REPORTED_ERRORS - 1]).toBe(
      `body[${MAX_REPORTED_ERRORS - 1}].type must be one of: a, b`
    );
    expect(lines.at(-1)).toBe(
      `…and ${9_000 - MAX_REPORTED_ERRORS} more errors; repair these and validate again`
    );
  });
});

describe('CompositionValidationError', () => {
  it('keeps every finding but prints the capped list', () => {
    const error = new CompositionValidationError(findings(9_000));
    expect(error.errors).toHaveLength(9_000);
    expect(error.message.split('\n')).toHaveLength(MAX_REPORTED_ERRORS + 2);
    expect(error.message).toMatch(/\n {2}…and 8980 more errors;/);
  });
});

class SecondCopyCompositionValidationError extends Error {
  readonly code: string;
  readonly errors: unknown;

  constructor(code: string, errors: unknown) {
    super('Invalid Composition');
    this.name = 'CompositionValidationError';
    this.code = code;
    this.errors = errors;
  }
}

describe('isCompositionValidationError', () => {
  it('recognizes one thrown by a second copy of the class', () => {
    const error = new SecondCopyCompositionValidationError(
      'COMPOSITION_INVALID',
      findings(1)
    );
    expect(error).not.toBeInstanceOf(CompositionValidationError);
    expect(isCompositionValidationError(error)).toBe(true);
    expect(
      isCompositionValidationError(new CompositionValidationError(findings(1)))
    ).toBe(true);
  });

  it.each([
    ['a plain Error', new Error('boom')],
    ['null', null],
    ['a string', 'CompositionValidationError'],
    [
      'an unknown code',
      new SecondCopyCompositionValidationError('NOT_A_CODE', []),
    ],
    [
      'another code',
      new SecondCopyCompositionValidationError('EMPTY_PACKS', []),
    ],
    [
      'errors that are not an array',
      new SecondCopyCompositionValidationError('COMPOSITION_INVALID', {}),
    ],
  ])('rejects %s', (_, value) => {
    expect(isCompositionValidationError(value)).toBe(false);
  });
});
