/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spawnSync } from 'node:child_process';

/** What a benchmark writes, so refreshing one baseline doesn't mark the next run as changed. */
const OUTPUTS = [
  ':!packages/isomer-benchmarks/baselines',
  ':!packages/isomer-benchmarks/docs/results.md',
  ':!docs/benchmarks/results.md',
];

const git = (repo: string, ...args: string[]) =>
  spawnSync('git', args, { cwd: repo, encoding: 'utf8' });

/**
 * The commit `repo` has checked out, and whether tracked files besides the
 * benchmark's own outputs differ from it. Outside a checkout, or without Git,
 * there is no commit to record; a checkout whose state can't be read throws.
 */
export const revision = (
  repo: string
): { commit: string | null; uncommitted?: boolean } => {
  const head = git(repo, 'rev-parse', 'HEAD');
  if (head.status !== 0) {
    return { commit: null };
  }
  const status = git(
    repo,
    'status',
    '--porcelain',
    '--untracked-files=no',
    '--',
    '.',
    ...OUTPUTS
  );
  if (status.status !== 0) {
    throw new Error(`git status failed in ${repo}:\n${status.stderr}`);
  }
  return { commit: head.stdout.trim(), uncommitted: status.stdout !== '' };
};
