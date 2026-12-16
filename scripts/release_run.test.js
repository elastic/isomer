/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { dispatch, report, runIdFrom, versionFrom } from './release_run.js';

const URL_OUTPUT =
  '✓ Created workflow_dispatch event for release.yml at 0.6\n\nhttps://github.com/elastic/isomer/actions/runs/987654\n';
const VERSION_LOG =
  'release\t[semantic-release] › ℹ  The next release version is 0.6.2\n';
const NO_RELEASE_LOG =
  'release\t[semantic-release] › ℹ  There are no relevant changes, so no new version is released.\n';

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
    return typeof answer === 'function' ? answer() : (answer ?? '');
  };
  return { calls, gh };
};

const gitWithTag = (tagged) => () =>
  tagged ? 'abc123\trefs/tags/v0.6.2\n' : '';

describe('runIdFrom', () => {
  it('reads the run ID from the printed URL', () => {
    expect(runIdFrom(URL_OUTPUT)).toBe('987654');
  });

  it('is undefined when no URL was printed', () => {
    expect(
      runIdFrom('✓ Created workflow_dispatch event for release.yml at 0.6\n')
    ).toBeUndefined();
  });
});

describe('versionFrom', () => {
  it('reads the next version', () => {
    expect(versionFrom(VERSION_LOG)).toBe('0.6.2');
  });

  it('is undefined only when the log says nothing releases', () => {
    expect(versionFrom(NO_RELEASE_LOG)).toBeUndefined();
  });

  it('throws on a log that says neither', () => {
    expect(() => versionFrom('')).toThrow(/neither a version/);
  });
});

describe('report', () => {
  const run = (answers, { dryRun, tagged = false }) =>
    report(
      '987654',
      { dryRun },
      { gh: fakeGh(answers).gh, git: gitWithTag(tagged) }
    );

  it('reports the next version of an untagged dry run', () => {
    expect(run({ 'run view': VERSION_LOG }, { dryRun: true })).toBe(
      'Next release: 0.6.2'
    );
  });

  it('reports nothing to release only when the log says so', () => {
    expect(run({ 'run view': NO_RELEASE_LOG }, { dryRun: true })).toBe(
      'Nothing to release.'
    );
  });

  it('throws when the log cannot be read, rather than reporting nothing to release', () => {
    expect(() =>
      run({ 'run view': new Error('HTTP 502') }, { dryRun: true })
    ).toThrow('HTTP 502');
  });

  it('throws when the run failed, before reading its log', () => {
    const { calls, gh } = fakeGh({ 'run watch': new Error('exited 1') });
    expect(() =>
      report('987654', { dryRun: true }, { gh, git: gitWithTag(false) })
    ).toThrow('exited 1');
    expect(calls).toEqual(['run watch 987654 --exit-status']);
  });

  it('throws when a dry run reports a version already tagged', () => {
    expect(() =>
      run({ 'run view': VERSION_LOG }, { dryRun: true, tagged: true })
    ).toThrow(/v0\.6\.2 is already released/);
  });

  it('reports a real run that tagged its version as published', () => {
    expect(
      run({ 'run view': VERSION_LOG }, { dryRun: false, tagged: true })
    ).toBe('Published 0.6.2.');
  });

  it('throws when a real run passed without tagging its version', () => {
    expect(() =>
      run({ 'run view': VERSION_LOG }, { dryRun: false, tagged: false })
    ).toThrow(/v0\.6\.2 is not tagged/);
  });
});

describe('dispatch', () => {
  const sleep = async () => {};

  it('returns the run in the printed URL', async () => {
    const { calls, gh } = fakeGh({
      'api user': 'maintainer\n',
      'run list': '111\n',
      'workflow run': URL_OUTPUT,
    });
    await expect(
      dispatch({ ref: '0.6', dryRun: true }, { gh, sleep })
    ).resolves.toBe('987654');
    expect(calls).toContain(
      'workflow run release.yml --ref 0.6 -f dry_run=true'
    );
  });

  it('without a URL, finds the one run that is new since dispatching', async () => {
    const lists = ['222\n111\n', '222\n111\n', '333\n222\n111\n'];
    const { calls, gh } = fakeGh({
      'api user': 'maintainer\n',
      'run list': () => lists.shift(),
      'workflow run': '✓ Created workflow_dispatch event\n',
    });
    await expect(
      dispatch({ ref: '0.6', dryRun: false }, { gh, sleep })
    ).resolves.toBe('333');
    expect(calls.filter((call) => call.startsWith('workflow run'))).toEqual([
      'workflow run release.yml --ref 0.6 -f dry_run=false',
    ]);
    expect(calls.find((call) => call.startsWith('run list'))).toContain(
      '--event workflow_dispatch --branch 0.6 --user maintainer'
    );
  });

  it('without a URL or a new run, tells you to resume rather than dispatch again', async () => {
    const { calls, gh } = fakeGh({
      'api user': 'maintainer\n',
      'run list': '111\n',
      'workflow run': '✓ Created workflow_dispatch event\n',
    });
    await expect(
      dispatch({ ref: '0.6', dryRun: false }, { gh, sleep, attempts: 3 })
    ).rejects.toThrow(
      /Do not dispatch again.*release_run\.js --run <id> --publish/
    );
    expect(
      calls.filter((call) => call.startsWith('workflow run'))
    ).toHaveLength(1);
  });

  it('without a URL, refuses to guess between several new runs', async () => {
    const lists = ['111\n', '333\n222\n111\n'];
    const { gh } = fakeGh({
      'api user': 'maintainer\n',
      'run list': () => lists.shift(),
      'workflow run': '',
    });
    await expect(
      dispatch({ ref: '0.6', dryRun: true }, { gh, sleep })
    ).rejects.toThrow(/runs 333, 222 are all new/);
  });
});
