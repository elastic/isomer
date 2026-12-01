/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';

/** What a benchmark writes, so refreshing one baseline doesn't mark the next run as changed. */
const OUTPUTS = [
  ':!packages/isomer-benchmarks/baselines',
  ':!packages/isomer-benchmarks/docs/results.md',
  ':!docs/benchmarks/results.md',
];

const git = (repo: string, ...args: string[]): string | null => {
  try {
    return execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    }).trim();
  } catch {
    return null;
  }
};

/** The commit `repo` has checked out, and whether tracked files besides the benchmark's own outputs differ from it. */
export const revision = (
  repo: string
): { commit: string | null; uncommitted?: boolean } => {
  const commit = git(repo, 'rev-parse', 'HEAD');
  const status = git(
    repo,
    'status',
    '--porcelain',
    '--untracked-files=no',
    '--',
    '.',
    ...OUTPUTS
  );
  return {
    commit,
    ...(status === null ? {} : { uncommitted: status !== '' }),
  };
};
