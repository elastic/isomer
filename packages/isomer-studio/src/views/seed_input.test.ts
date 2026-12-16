/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { seedInput } from './seed_input';

describe('seedInput', () => {
  it('is empty without a schema', () => {
    expect(seedInput(undefined)).toEqual({});
  });

  it('seeds const, the first anyOf or oneOf branch, and the first non-null type', () => {
    expect(
      seedInput({
        type: 'object',
        required: ['kind', 'either', 'one', 'maybe'],
        properties: {
          kind: { type: 'string', const: 'x' },
          either: { anyOf: [{ type: 'number' }, { type: 'string' }] },
          one: { oneOf: [{ type: 'boolean' }] },
          maybe: { type: ['null', 'integer'] },
        },
      })
    ).toEqual({ kind: 'x', either: 0, one: false, maybe: 0 });
  });

  it('fills required properties and defaults, and skips optional ones', () => {
    expect(
      seedInput({
        type: 'object',
        required: ['id', 'tags', 'nested'],
        properties: {
          id: { type: 'string' },
          tags: { type: 'array' },
          nested: {
            type: 'object',
            required: ['level'],
            properties: { level: { enum: ['low', 'high'] } },
          },
          limit: { type: 'integer', default: 5 },
          note: { type: 'string' },
        },
      })
    ).toEqual({
      id: '',
      tags: [],
      nested: { level: 'low' },
      limit: 5,
    });
  });
});
