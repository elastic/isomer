/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  dispatch,
  hasTag,
  report,
  resultOf,
  runIdFrom,
} from './release_run.js';

const URL_OUTPUT =
  '✓ Created workflow_dispatch event for release.yml at 0.6\n\nhttps://github.com/elastic/isomer/actions/runs/987654\n';
const result = (fields) => JSON.stringify(fields);
const DRY = result({ dryRun: true, version: '0.6.2', published: false });
const DRY_NONE = result({ dryRun: true, version: null });
const REAL = result({ dryRun: false, version: '0.6.2', published: true });
const REAL_UNPUBLISHED = result({
  dryRun: false,
  version: '0.6.2',
  published: false,
});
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

const run = (json, { dryRun, remote = '' }) =>
  report(
    '987654',
    { dryRun },
    {
      gh: (args) =>
        args[1] === 'view'
          ? JSON.stringify({
              attempt: 1,
              status: 'completed',
              conclusion: 'success',
            })
          : '',
      git: () => remote,
      readResult: () => {
        if (json instanceof Error) {
          throw json;
        }
        return json;
      },
    }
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

describe('resultOf', () => {
  it('throws on an artifact that is not a release result', () => {
    expect(() => resultOf('{}', '1')).toThrow(/not a release result/);
    expect(() =>
      resultOf(result({ dryRun: true, version: 'v0.6.2' }), '1')
    ).toThrow(/not a release result/);
  });
});

describe('report', () => {
  it('reports the next version of an untagged dry run', () => {
    expect(run(DRY, { dryRun: true })).toBe('Next release: 0.6.2');
  });

  it('reads the version from the result, not a log that quotes another release', () => {
    const { calls, gh } = fakeGh({
      'run view 987654 --log': 'The next release version is 0.6.2\n',
      'run view': JSON.stringify({
        attempt: 1,
        status: 'completed',
        conclusion: 'success',
      }),
    });
    expect(
      report(
        '987654',
        { dryRun: true },
        {
          gh,
          git: () => '',
          readResult: () =>
            result({ dryRun: true, version: '0.6.3', published: false }),
        }
      )
    ).toBe('Next release: 0.6.3');
    expect(calls).not.toContain('run view 987654 --log');
  });

  it('reads the result of the attempt it watched, not an earlier one', () => {
    const results = {
      1: REAL,
      2: result({ dryRun: false, version: null }),
    };
    const { gh } = fakeGh({
      'run view': JSON.stringify({
        attempt: 2,
        status: 'completed',
        conclusion: 'success',
      }),
    });
    expect(
      report(
        '987654',
        { dryRun: false },
        {
          gh,
          git: () => TAG_REF,
          readResult: (_run, attempt) => results[attempt],
        }
      )
    ).toBe('Nothing was released.');
  });

  it('watches a rerun that started after the watch returned, and reads it only once it passed', () => {
    const views = [
      { attempt: 2, status: 'in_progress', conclusion: '' },
      { attempt: 2, status: 'completed', conclusion: 'success' },
    ];
    const calls = [];
    const read = [];
    const gh = (args) => {
      calls.push(args.slice(0, 2).join(' '));
      return args[1] === 'view' ? JSON.stringify(views.shift()) : '';
    };
    expect(
      report(
        '987654',
        { dryRun: true },
        {
          gh,
          git: () => '',
          readResult: (_run, attempt) => {
            read.push(attempt);
            return DRY;
          },
        }
      )
    ).toBe('Next release: 0.6.2');
    expect(calls).toEqual(['run watch', 'run view', 'run watch', 'run view']);
    expect(read).toEqual([2]);
  });

  it('reads no result from an attempt that did not pass', () => {
    const { gh } = fakeGh({
      'run view': JSON.stringify({
        attempt: 2,
        status: 'completed',
        conclusion: 'cancelled',
      }),
    });
    let read = false;
    expect(() =>
      report(
        '987654',
        { dryRun: true },
        {
          gh,
          git: () => '',
          readResult: () => {
            read = true;
            return DRY;
          },
        }
      )
    ).toThrow(/attempt 2 ended cancelled/);
    expect(read).toBe(false);
  });

  it('reports nothing to release only when the result says so', () => {
    expect(run(DRY_NONE, { dryRun: true })).toBe('Nothing to release.');
  });

  it('throws when the result cannot be downloaded', () => {
    expect(() => run(new Error('HTTP 502'), { dryRun: true })).toThrow(
      'HTTP 502'
    );
  });

  it('throws when the run failed, before reading its result', () => {
    const { calls, gh } = fakeGh({ 'run watch': new Error('exited 1') });
    const readResult = vi.fn();
    expect(() =>
      report('987654', { dryRun: true }, { gh, git: () => '', readResult })
    ).toThrow('exited 1');
    expect(calls).toEqual(['run watch 987654 --exit-status']);
    expect(readResult).not.toHaveBeenCalled();
  });

  it('throws when a dry run reports a version already tagged', () => {
    expect(() => run(DRY, { dryRun: true, remote: TAG_REF })).toThrow(
      /v0\.6\.2 is already released/
    );
  });

  it('does not take a git warning for a tag', () => {
    expect(
      run(DRY, {
        dryRun: true,
        remote:
          'warning: redirecting to https://github.com/elastic/isomer.git/\n',
      })
    ).toBe('Next release: 0.6.2');
  });

  it('reports a real run that published and pushed its tag as published', () => {
    expect(run(REAL, { dryRun: false, remote: TAG_REF })).toBe(
      'Published 0.6.2.'
    );
  });

  it('throws when --publish follows a dry run, even with the tag on origin', () => {
    expect(() => run(DRY, { dryRun: false, remote: TAG_REF })).toThrow(
      /was a dry run/
    );
  });

  it('throws when a real run passed without publishing', () => {
    expect(() =>
      run(REAL_UNPUBLISHED, { dryRun: false, remote: TAG_REF })
    ).toThrow(/did not publish 0\.6\.2/);
  });

  it('throws when a real run published but its tag is not on origin', () => {
    expect(() => run(REAL, { dryRun: false })).toThrow(
      /v0\.6\.2 is not on origin/
    );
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
