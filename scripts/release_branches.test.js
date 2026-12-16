/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { releaseBranchOverride } from './release_branches.js';

describe('releaseBranchOverride', () => {
  it.each([
    ['main', 'v0.6.1', undefined],
    ['0.6.x', 'v0.6.1', undefined],
    ['0.6', 'v0.6.1', '0.6'],
    ['0.6', 'v0.6.2', '0.6'],
    ['0.6', 'v0.7.0', undefined],
    ['0.6', 'v1.0.0', undefined],
    ['1.0', 'v0.9.3', '1.0'],
    ['0.10', 'v0.9.0', '0.10'],
    ['0.6', undefined, '0.6'],
  ])('%s with highest release %s releases as %s', (ref, tag, branch) => {
    expect(releaseBranchOverride(ref, tag)).toBe(branch);
  });
});
