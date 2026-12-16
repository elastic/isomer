/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { backportPlan, openedBranch } from './maintenance.js';

describe('openedBranch', () => {
  it.each([
    [['v0.7.0'], '0.7'],
    [['v1.0.0'], '1.0'],
    [['v0.7.1'], undefined],
    [[], undefined],
  ])('%j opens %s', (tags, branch) => {
    expect(openedBranch(tags)).toBe(branch);
  });
});

describe('backportPlan', () => {
  const hash = (n) => `${n}`.repeat(40);
  const plan = (overrides) =>
    backportPlan({
      branch: '0.6',
      release: 'minor',
      patches: [
        { hash: hash(1), subject: 'fix(sdk): one (#596)' },
        { hash: hash(2), subject: 'fix(sdk): two (#601)' },
        { hash: hash(3), subject: 'fix(sdk): three (#602)' },
        { hash: hash(4), subject: 'fix(sdk): four (#603)' },
        { hash: hash(5), subject: 'fix(sdk): five' },
      ],
      landed: '',
      pending: [],
      conflicted: [],
      ...overrides,
    }).map(({ head }) => head);

  it('backports nothing while main releases its patches itself', () => {
    expect(plan({ release: 'patch' })).toStrictEqual([]);
    expect(plan({ release: null })).toStrictEqual([]);
  });

  it('backports each patch not on the branch, waiting, or reported', () => {
    expect(
      plan({
        landed: `fix(sdk): one\n\n(cherry picked from commit ${hash(1)})\nfix(sdk): two (#601) (#610)\n`,
        pending: ['backport/0.6/pr-602'],
        conflicted: ['603'],
      })
    ).toStrictEqual([`backport/0.6/${hash(5).slice(0, 12)}`]);
  });

  it('does not take a later pull request number for an earlier one', () => {
    expect(plan({ landed: 'fix: x (#5960)\n' })).toContain(
      'backport/0.6/pr-596'
    );
  });
});
