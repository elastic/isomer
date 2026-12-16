/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import {
  dispatch,
  hasTag,
  outcomeOf,
  report,
  runIdFrom,
} from './release_run.js';

const URL_OUTPUT =
  '✓ Created workflow_dispatch event for release.yml at 0.6\n\nhttps://github.com/elastic/isomer/actions/runs/987654\n';
const line = (text) =>
  `release\tRelease\t2026-12-16T10:00:00Z [semantic-release] › ${text}\n`;
const DRY_START = line(
  '⚠  Run automated release from branch 0.6 on repository https://github.com/elastic/isomer in dry-run mode'
);
const REAL_START = line(
  '✔  Run automated release from branch 0.6 on repository https://github.com/elastic/isomer'
);
const VERSION = line('ℹ  The next release version is 0.6.2');
const NO_RELEASE = line(
  'ℹ  There are no relevant changes, so no new version is released.'
);
const PUBLISHED =
  line('✔  Created tag v0.6.2') +
  line('✔  Published release 0.6.2 on default channel');
const TAG_REF = 'abc123\trefs/tags/v0.6.2\n';

/** A `gh` that answers by subcommand and records each call. */
const fakeGh = (answers) => {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(' '));
    const key = Object.keys(answers).find((prefix) =>
      args.join(' ').startsWith(prefix)
    );
    const answer = answers[key];
    if (answer instanceof Error) {
      throw answer;
    }
    return answer ?? '';
  };
  return { calls, gh };
};

const run = (log, { dryRun, remote = '' }) =>
  report(
    '987654',
    { dryRun },
    { gh: fakeGh({ 'run view': log }).gh, git: () => remote }
  );

describe('runIdFrom', () => {
  it('reads the run ID from the printed URL', () => {
    expect(runIdFrom(URL_OUTPUT)).toBe('987654');
  });

  it('is undefined when no URL was printed', () => {
    expect(runIdFrom('✓ Created workflow_dispatch event\n')).toBeUndefined();
  });
});

describe('hasTag', () => {
  it('matches only the exact tag ref', () => {
    expect(hasTag(TAG_REF, 'v0.6.2')).toBe(true);
    expect(hasTag('abc123\trefs/tags/v0.6.20\n', 'v0.6.2')).toBe(false);
    expect(
      hasTag(
        'warning: redirecting to https://github.com/elastic/isomer.git/\n',
        'v0.6.2'
      )
    ).toBe(false);
  });
});

describe('outcomeOf', () => {
  it('throws when the log does not show semantic-release starting', () => {
    expect(() => outcomeOf(VERSION, '1')).toThrow(
      /does not show semantic-release starting/
    );
  });

  it('throws on a log that reports neither a version nor that nothing releases', () => {
    expect(() => outcomeOf(DRY_START, '1')).toThrow(/neither a version/);
  });
});

describe('report', () => {
  it('reports the next version of an untagged dry run', () => {
    expect(run(DRY_START + VERSION, { dryRun: true })).toBe(
      'Next release: 0.6.2'
    );
  });

  it('reports nothing to release only when the log says so', () => {
    expect(run(DRY_START + NO_RELEASE, { dryRun: true })).toBe(
      'Nothing to release.'
    );
  });

  it('throws when the log cannot be read', () => {
    expect(() => run(new Error('HTTP 502'), { dryRun: true })).toThrow(
      'HTTP 502'
    );
  });

  it('throws when the run failed, before reading its log', () => {
    const { calls, gh } = fakeGh({ 'run watch': new Error('exited 1') });
    expect(() =>
      report('987654', { dryRun: true }, { gh, git: () => '' })
    ).toThrow('exited 1');
    expect(calls).toEqual(['run watch 987654 --exit-status']);
  });

  it('throws when a dry run reports a version already tagged', () => {
    expect(() =>
      run(DRY_START + VERSION, { dryRun: true, remote: TAG_REF })
    ).toThrow(/v0\.6\.2 is already released/);
  });

  it('does not take a git warning for a tag', () => {
    expect(
      run(DRY_START + VERSION, {
        dryRun: true,
        remote:
          'warning: redirecting to https://github.com/elastic/isomer.git/\n',
      })
    ).toBe('Next release: 0.6.2');
  });

  it('reports a real run that logged and pushed its tag as published', () => {
    expect(
      run(REAL_START + VERSION + PUBLISHED, { dryRun: false, remote: TAG_REF })
    ).toBe('Published 0.6.2.');
  });

  it('throws when --publish follows a dry run, even with the tag on origin', () => {
    expect(() =>
      run(DRY_START + VERSION, { dryRun: false, remote: TAG_REF })
    ).toThrow(/was a dry run/);
  });

  it('throws when a real run passed without logging its publish', () => {
    expect(() =>
      run(REAL_START + VERSION, { dryRun: false, remote: TAG_REF })
    ).toThrow(/does not show it tagging and publishing 0\.6\.2/);
  });

  it('throws when a real run logged its publish but the tag is not on origin', () => {
    expect(() =>
      run(REAL_START + VERSION + PUBLISHED, { dryRun: false })
    ).toThrow(/v0\.6\.2 is not on origin/);
  });
});

describe('dispatch', () => {
  it('returns the run in the printed URL', () => {
    const { calls, gh } = fakeGh({ 'workflow run': URL_OUTPUT });
    expect(dispatch({ ref: '0.6', dryRun: true }, { gh })).toBe('987654');
    expect(calls).toEqual([
      'workflow run release.yml --ref 0.6 -f dry_run=true',
    ]);
  });

  it('without a URL, asks for --run rather than guessing a run or dispatching again', () => {
    const { calls, gh } = fakeGh({
      'workflow run': '✓ Created workflow_dispatch event\n',
    });
    expect(() => dispatch({ ref: '0.6', dryRun: false }, { gh })).toThrow(
      /Do not dispatch again.*--run <id> --publish/
    );
    expect(calls).toEqual([
      'workflow run release.yml --ref 0.6 -f dry_run=false',
    ]);
  });
});
