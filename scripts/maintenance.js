/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Maintenance branches: `0.6` takes patches to `0.6.x` after `main` moves on. See RELEASING.md.
 *
 * `node scripts/maintenance.js open` creates the branch for a major or minor release tagged at `HEAD`.
 * `node scripts/maintenance.js backport [--dry-run]` backports to the branch of `main`'s last release every patch
 * since it, once `main` holds a minor or breaking change past it; until then `main` releases the patch itself. It
 * opens one pull request per patch not yet on the branch and starts `ci` on it, which a pull request opened by the
 * workflow's token does not.
 *
 * Both call the GitHub API through `gh` with `GH_TOKEN` and `GH_REPO`.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { analyzeCommits } from './semantic_release_workspace.js';
import { repoRoot } from './workspace_packages.js';

const RELEASE_TAG = /^v(\d+)\.(\d+)\.\d+$/;

/** The maintenance branch of a release tag's minor: `v0.6.1` is on `0.6`. */
export const maintenanceBranchOf = (tag) => {
  const match = RELEASE_TAG.exec(tag);
  return match === null ? undefined : `${match[1]}.${match[2]}`;
};

/** The branch a major or minor release opens, from the tags at its commit. */
export const openedBranch = (tags) =>
  tags
    .filter((tag) => /^v\d+\.\d+\.0$/.test(tag))
    .map(maintenanceBranchOf)
    .at(0);

/** Marks the comment left on a pull request whose backport did not apply. */
export const conflictMarker = (branch) => `<!-- isomer-backport:${branch} -->`;

/** The pull request a squash-merged commit's subject ends with: `fix: x (#596)`. */
const pullRequestOf = (subject) => /\(#(\d+)\)$/.exec(subject)?.[1];

/**
 * The patches to backport to `branch`, oldest first: none while `main` releases them itself, and none already on
 * the branch (by `git cherry-pick -x` trailer or pull request number), already waiting in a backport branch, or
 * already reported as conflicting.
 */
export const backportPlan = ({
  branch,
  release,
  patches,
  landed,
  pending,
  conflicted,
}) => {
  if (release !== 'minor' && release !== 'major') {
    return [];
  }
  return patches
    .map(({ hash, subject }) => {
      const pr = pullRequestOf(subject);
      return {
        hash,
        subject,
        pr,
        head: `backport/${branch}/${pr === undefined ? hash.slice(0, 12) : `pr-${pr}`}`,
      };
    })
    .filter(
      ({ hash, pr, head }) =>
        !landed.includes(`cherry picked from commit ${hash}`) &&
        (pr === undefined || !landed.includes(`(#${pr})`)) &&
        !pending.includes(head) &&
        (pr === undefined || !conflicted.includes(pr))
    );
};

const run = (command, args, options = {}) =>
  execFileSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'inherit'],
    ...options,
  }).trim();

const git = (...args) => run('git', args);
const gh = (...args) => run('gh', args);

const lines = (text) => text.split('\n').filter(Boolean);

const remoteBranchExists = (branch) =>
  JSON.parse(
    gh('api', `repos/{owner}/{repo}/git/matching-refs/heads/${branch}`)
  ).some(({ ref }) => ref === `refs/heads/${branch}`);

/** Creates the maintenance branch for a major or minor release tagged at `HEAD`. */
export const openBranch = () => {
  const branch = openedBranch(
    lines(git('tag', '--points-at', 'HEAD', '--list', 'v[0-9]*'))
  );
  if (branch === undefined) {
    console.log('HEAD is not a major or minor release; no branch to open');
    return;
  }
  if (remoteBranchExists(branch)) {
    console.log('%s already exists', branch);
    return;
  }
  gh(
    'api',
    'repos/{owner}/{repo}/git/refs',
    '-f',
    `ref=refs/heads/${branch}`,
    '-f',
    `sha=${git('rev-parse', 'HEAD')}`
  );
  console.log('Opened %s', branch);
};

const commitsSince = (tag) =>
  lines(git('rev-list', '--reverse', `${tag}..HEAD`)).map((hash) => ({
    hash,
    message: git('log', '-1', '--format=%B', hash),
  }));

const releaseOf = (commits, tag) => {
  const [[, config]] = JSON.parse(
    readFileSync(join(repoRoot, '.releaserc.json'), 'utf-8')
  ).plugins;
  return analyzeCommits(config, {
    commits,
    cwd: repoRoot,
    lastRelease: { gitHead: git('rev-list', '-1', tag) },
    logger: { log() {} },
  });
};

const conflictedPullRequests = (branch, prs) =>
  prs.filter((pr) =>
    gh(
      'api',
      `repos/{owner}/{repo}/issues/${pr}/comments`,
      '--paginate',
      '--jq',
      '.[].body'
    ).includes(conflictMarker(branch))
  );

const reportConflict = ({ branch, hash, pr }) => {
  if (pr === undefined) {
    console.log(
      '::warning::%s does not apply to %s; backport it by hand',
      hash,
      branch
    );
    return;
  }
  gh(
    'pr',
    'comment',
    pr,
    '--body',
    [
      conflictMarker(branch),
      `This patch does not apply cleanly to \`${branch}\`, so it was not backported. Backport it by hand:`,
      '',
      '```sh',
      `git fetch origin ${branch} && git switch -c backport/${branch}/pr-${pr} origin/${branch}`,
      `git cherry-pick -x ${hash}`,
      '```',
      '',
      `Resolve the conflicts, push, and open a pull request against \`${branch}\`.`,
    ].join('\n')
  );
};

/** Opens a backport pull request for each patch `backportPlan` returns, and starts `ci` on each. */
export const backport = async ({ dryRun }) => {
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*');
  const branch = maintenanceBranchOf(tag);
  const commits = commitsSince(tag);
  const release = await releaseOf(commits, tag);
  console.log('main has a %s release since %s', release ?? 'no', tag);
  if (release !== 'minor' && release !== 'major') {
    return;
  }
  if (!lines(git('branch', '--remotes', '--list', `origin/${branch}`)).length) {
    console.log(
      '::warning::No %s branch to backport to; see RELEASING.md',
      branch
    );
    return;
  }

  const patches = [];
  for (const commit of commits) {
    if ((await releaseOf([commit], tag)) === 'patch') {
      patches.push({
        hash: commit.hash,
        subject: commit.message.split('\n')[0],
      });
    }
  }
  const options = {
    branch,
    release,
    patches,
    landed: git('log', '--format=%B', `${tag}..origin/${branch}`),
    pending: lines(
      git('branch', '--remotes', '--list', `origin/backport/${branch}/*`)
    ).map((ref) => ref.replace(/^origin\//, '')),
    conflicted: [],
  };
  const candidates = backportPlan(options).flatMap(({ pr }) => pr ?? []);
  const plan = backportPlan({
    ...options,
    conflicted: dryRun ? [] : conflictedPullRequests(branch, candidates),
  });
  console.log(
    'Backporting %d of %d patches to %s',
    plan.length,
    patches.length,
    branch
  );

  for (const pick of plan) {
    console.log('%s: %s', pick.head, pick.subject);
    if (dryRun) {
      continue;
    }
    git('switch', '--quiet', '-C', pick.head, `origin/${branch}`);
    try {
      git('cherry-pick', '-x', pick.hash);
    } catch {
      git('cherry-pick', '--abort');
      reportConflict({ branch, ...pick });
      continue;
    }
    git('push', 'origin', pick.head);
    gh(
      'pr',
      'create',
      '--base',
      branch,
      '--head',
      pick.head,
      '--title',
      pick.subject,
      '--body',
      `Backports ${pick.pr === undefined ? pick.hash : `#${pick.pr}`} to \`${branch}\` for the next \`${branch}.x\` patch.\n\nOpened by \`backport.yml\`, whose pull requests do not start \`ci\` on their own; it started a \`ci\` run on this branch. To run it again, use **Run workflow** on \`ci\` with this branch.`
    );
    gh('workflow', 'run', 'ci.yml', '--ref', pick.head);
  }
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    positionals: [command],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: { 'dry-run': { default: false, type: 'boolean' } },
  });
  if (command === 'open') {
    openBranch();
  } else if (command === 'backport') {
    await backport({ dryRun: values['dry-run'] });
  } else {
    throw new Error(
      'Usage: node scripts/maintenance.js open|backport [--dry-run]'
    );
  }
}
