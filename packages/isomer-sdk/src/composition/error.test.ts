/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { isIsomerError, ISOMER_ERROR_CODES, IsomerError } from './error';
import {
  CompositionValidationError,
  isCompositionValidationError,
} from './validation_error';

// What the other build's copy of each class looks like to this one: the same
// name and fields, another identity.
class OtherIsomerError extends Error {
  readonly code: string;

  constructor(code: string) {
    super('from the other build');
    this.name = 'IsomerError';
    this.code = code;
  }
}

class OtherCompositionValidationError extends Error {
  readonly code = 'COMPOSITION_INVALID';
  readonly errors: unknown = [];

  constructor() {
    super('from the other build');
    this.name = 'CompositionValidationError';
  }
}

const notErrors: unknown[] = [
  new Error('plain'),
  null,
  undefined,
  'IsomerError',
  42,
];

describe('isIsomerError', () => {
  it('recognizes an IsomerError, and one from another copy of the class', () => {
    const other = new OtherIsomerError(ISOMER_ERROR_CODES.UNKNOWN_VIEW);
    expect(other).not.toBeInstanceOf(IsomerError);
    expect(isIsomerError(other)).toBe(true);
    expect(
      isIsomerError(new IsomerError(ISOMER_ERROR_CODES.EMPTY_PACKS, 'none'))
    ).toBe(true);
  });

  it('checks the code when one is passed', () => {
    const error = new IsomerError(ISOMER_ERROR_CODES.UNKNOWN_VIEW, 'nope');
    expect(isIsomerError(error, ISOMER_ERROR_CODES.UNKNOWN_VIEW)).toBe(true);
    expect(isIsomerError(error, ISOMER_ERROR_CODES.EMPTY_PACKS)).toBe(false);
  });

  it.each(notErrors)('rejects %s', (value) => {
    expect(isIsomerError(value)).toBe(false);
  });

  it('rejects the right name with a code that is not one of the codes', () => {
    expect(isIsomerError(new OtherIsomerError('NOT_A_CODE'))).toBe(false);
    expect(isIsomerError({ name: 'IsomerError', code: undefined })).toBe(false);
  });
});

describe('isCompositionValidationError', () => {
  it('recognizes one, and one from another copy of the class', () => {
    const other = new OtherCompositionValidationError();
    expect(other).not.toBeInstanceOf(CompositionValidationError);
    expect(isCompositionValidationError(other)).toBe(true);
    expect(
      isCompositionValidationError(new CompositionValidationError([]))
    ).toBe(true);
  });

  it.each(notErrors)('rejects %s', (value) => {
    expect(isCompositionValidationError(value)).toBe(false);
  });

  it('rejects the right name with another code, or without an errors array', () => {
    const name = 'CompositionValidationError';
    expect(
      isCompositionValidationError({ name, code: 'NOT_A_CODE', errors: [] })
    ).toBe(false);
    expect(
      isCompositionValidationError({
        name,
        code: ISOMER_ERROR_CODES.UNKNOWN_VIEW,
        errors: [],
      })
    ).toBe(false);
    expect(
      isCompositionValidationError({
        name,
        code: ISOMER_ERROR_CODES.COMPOSITION_INVALID,
        errors: 'none',
      })
    ).toBe(false);
  });

  it('is not an IsomerError, nor the other way round', () => {
    expect(isIsomerError(new CompositionValidationError([]))).toBe(false);
    expect(
      isCompositionValidationError(
        new IsomerError(ISOMER_ERROR_CODES.COMPOSITION_INVALID, 'x')
      )
    ).toBe(false);
  });
});
