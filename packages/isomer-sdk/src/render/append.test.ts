/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { append } from './append';

describe('append', () => {
  it('appends more items than a spread into push can take', () => {
    const items = Array.from({ length: 500_000 }, (_, index) => index);
    const target = [-1];
    append(target, items);
    expect(target).toHaveLength(500_001);
    expect(target.at(-1)).toBe(499_999);
  });
});
