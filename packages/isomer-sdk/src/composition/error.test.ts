/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { isIsomerError, IsomerError } from './error';

class SecondCopyIsomerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'IsomerError';
    this.code = code;
  }
}

describe('isIsomerError', () => {
  it('recognizes an IsomerError thrown by a second copy of the class', () => {
    const error = new SecondCopyIsomerError('EMPTY_PACKS', 'no packs');
    expect(error).not.toBeInstanceOf(IsomerError);
    expect(isIsomerError(error)).toBe(true);
    expect(isIsomerError(new IsomerError('EMPTY_PACKS', 'no packs'))).toBe(
      true
    );
  });

  it('matches a requested code only', () => {
    const error = new SecondCopyIsomerError('EMPTY_PACKS', 'no packs');
    expect(isIsomerError(error, 'EMPTY_PACKS')).toBe(true);
    expect(isIsomerError(error, 'UNKNOWN_VIEW')).toBe(false);
  });

  it.each([
    ['a plain Error', new Error('boom')],
    ['null', null],
    ['a string', 'IsomerError'],
    ['an unknown code', new SecondCopyIsomerError('NOT_A_CODE', 'boom')],
    [
      'a CompositionValidationError',
      {
        name: 'CompositionValidationError',
        code: 'COMPOSITION_INVALID',
        message: '',
        errors: [],
      },
    ],
  ])('rejects %s', (_, value) => {
    expect(isIsomerError(value)).toBe(false);
  });
});
