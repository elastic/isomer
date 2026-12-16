/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { backportPlan } from './maintenance.js';

describe('backportPlan', () => {
  const hash = (n) => `${n}`.repeat(40);
  const patch = (n, message) => ({ hash: hash(n), message });
  const plan = (overrides) =>
    backportPlan({
      branch: '0.6',
      release: 'minor',
      patches: [
        patch(1, 'fix(sdk): one (#596)'),
        patch(2, 'fix(sdk): two (#601)'),
        patch(3, 'fix(sdk): three (#602)'),
        patch(4, 'fix(sdk): four (#603)'),
        patch(5, 'fix(sdk): five'),
      ],
      landed: '',
      pullRequests: {},
      branches: [],
      conflicted: [],
      ...overrides,
    }).map(({ head, action }) => `${head} ${action}`);
  const pullRequest = (state) => ({ number: 1, sha: 'a'.repeat(40), state });

  it('backports nothing while main releases its patches itself', () => {
    expect(plan({ release: 'patch' })).toStrictEqual([]);
    expect(plan({ release: null })).toStrictEqual([]);
  });

  it('backports each patch not on the branch, with a pull request, or reported', () => {
    expect(
      plan({
        landed: `fix(sdk): one\n\n(cherry picked from commit ${hash(1)})\nfix(sdk): two (#601) (#610)\n`,
        pullRequests: { 'backport/0.6/pr-602': pullRequest('CLOSED') },
        branches: ['backport/0.6/pr-602'],
        conflicted: ['603'],
      })
    ).toStrictEqual([`backport/0.6/${hash(5).slice(0, 12)} pick`]);
  });

  it('opens the pull request for a branch an earlier run pushed without one', () => {
    expect(
      plan({
        patches: [patch(1, 'fix(sdk): one (#596)')],
        branches: ['backport/0.6/pr-596'],
      })
    ).toStrictEqual(['backport/0.6/pr-596 open']);
  });

  describe('a patch reverted later on main', () => {
    const patches = [
      patch(1, 'fix(sdk): one (#596)'),
      patch(
        2,
        `revert: fix(sdk): one (#611)\n\nThis reverts commit ${hash(1)}.`
      ),
    ];

    it('drops the patch and its revert when the branch never got it', () => {
      expect(plan({ patches })).toStrictEqual([]);
      expect(
        plan({
          patches,
          pullRequests: { 'backport/0.6/pr-596': pullRequest('CLOSED') },
        })
      ).toStrictEqual([]);
    });

    it('backports the revert when the branch has the patch', () => {
      expect(
        plan({
          patches,
          landed: `x\n\n(cherry picked from commit ${hash(1)})\n`,
        })
      ).toStrictEqual(['backport/0.6/pr-611 pick']);
      expect(
        plan({
          patches,
          pullRequests: { 'backport/0.6/pr-596': pullRequest('MERGED') },
        })
      ).toStrictEqual(['backport/0.6/pr-611 pick']);
    });

    it("closes the patch's open backport pull request instead", () => {
      expect(
        plan({
          patches,
          pullRequests: { 'backport/0.6/pr-596': pullRequest('OPEN') },
        })
      ).toStrictEqual(['backport/0.6/pr-596 close']);
    });

    const revertOf = (n, target, pr) =>
      patch(n, `revert: x (#${pr})\n\nThis reverts commit ${hash(target)}.`);
    const restored = [...patches, revertOf(3, 2, 613)];

    it('backports a patch again once a revert of its revert restores it', () => {
      expect(plan({ patches: restored })).toStrictEqual([
        'backport/0.6/pr-596 pick',
      ]);
    });

    it('backports the revert of a revert the branch has', () => {
      expect(
        plan({
          patches: restored,
          landed: `x\n\n(cherry picked from commit ${hash(1)})\ny\n\n(cherry picked from commit ${hash(2)})\n`,
        })
      ).toStrictEqual(['backport/0.6/pr-613 pick']);
    });

    it('reopens a backport closed for a revert once the patch is restored', () => {
      const pullRequests = { 'backport/0.6/pr-596': pullRequest('CLOSED') };
      expect(
        plan({
          patches: restored,
          pullRequests,
          autoClosed: ['backport/0.6/pr-596'],
        })
      ).toStrictEqual(['backport/0.6/pr-596 reopen']);
      expect(plan({ patches: restored, pullRequests })).toStrictEqual([]);
    });

    it('backports a revert of an earlier release', () => {
      expect(
        plan({
          patches: [
            patch(
              3,
              `revert: fix(sdk): released (#612)\n\nThis reverts commit ${hash(9)}.`
            ),
          ],
        })
      ).toStrictEqual(['backport/0.6/pr-612 pick']);
    });
  });

  it('does not take a later pull request number for an earlier one', () => {
    expect(plan({ landed: 'fix: x (#5960)\n' })).toContain(
      'backport/0.6/pr-596 pick'
    );
  });
});
