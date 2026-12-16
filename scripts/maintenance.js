/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Backports patches to maintenance branches: `0.6` takes the patches to `0.6.x` after `main` moves on. See
 * RELEASING.md.
 *
 * `node scripts/maintenance.js backport [--dry-run]` backports to the branch of `main`'s last release every patch
 * since it, once `main` holds a minor or breaking change past it; until then `main` releases the patch itself. It
 * opens the branch at that release when it does not exist yet, so the branch holds every release on its line, and
 * opens one pull request per patch not yet on it. It calls the GitHub API through `gh` with `GH_TOKEN` and `GH_REPO`.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { analyzeCommits } from './semantic_release_workspace.js';
import { repoRoot } from './workspace_packages.js';

/** The account the workflow's token comments as; only its conflict reports count. */
export const BOT = 'github-actions[bot]';

/** The maintenance branch of a release tag's minor: `v0.6.1` is on `0.6`. */
export const maintenanceBranchOf = (tag) => {
  const match = /^v(\d+)\.(\d+)\.\d+$/.exec(tag);
  return match === null ? undefined : `${match[1]}.${match[2]}`;
};

/** Marks the comment left on a pull request whose backport did not apply. */
export const conflictMarker = (branch) => `<!-- isomer-backport:${branch} -->`;

/** The pull request a squash-merged commit's subject ends with: `fix: x (#596)`. */
const pullRequestOf = (subject) => /\(#(\d+)\)$/.exec(subject)?.[1];

const revertedBy = (message) =>
  [...message.matchAll(/This reverts commit ([0-9a-f]{40})/g)].map(
    ([, hash]) => hash
  );

/**
 * The patches to backport to `branch`, oldest first, each with the branch it is picked onto. There are none while
 * `main` releases them itself. A patch is left out when it is already on the branch (by `git cherry-pick -x`
 * trailer or pull request number), when its backport already has a pull request in any state, so closing one drops
 * it, or when a conflict was reported for it. A patch reverted later and that revert both drop out.
 * `action` is `pick` to cherry-pick and push, or `open` when an earlier run pushed the branch but opened no pull
 * request.
 */
export const backportPlan = ({
  branch,
  release,
  patches,
  landed,
  pullRequests,
  branches,
  conflicted,
}) => {
  if (release !== 'minor' && release !== 'major') {
    return [];
  }
  const hashes = new Set(patches.map(({ hash }) => hash));
  const reverted = new Set(
    patches.flatMap(({ message }) =>
      revertedBy(message).filter((hash) => hashes.has(hash))
    )
  );
  return patches
    .filter(
      ({ hash, message }) =>
        !reverted.has(hash) &&
        !revertedBy(message).some((target) => reverted.has(target))
    )
    .map(({ hash, message }) => {
      const subject = message.split('\n')[0];
      const pr = pullRequestOf(subject);
      const head = `backport/${branch}/${pr === undefined ? hash.slice(0, 12) : `pr-${pr}`}`;
      return {
        hash,
        subject,
        pr,
        head,
        action: branches.includes(head) ? 'open' : 'pick',
      };
    })
    .filter(
      ({ hash, pr, head }) =>
        !landed.includes(`cherry picked from commit ${hash}`) &&
        (pr === undefined || !landed.includes(`(#${pr})`)) &&
        !Object.hasOwn(pullRequests, head) &&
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

const lines = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

const remoteBranches = (pattern) =>
  lines(
    git(
      'for-each-ref',
      '--format=%(refname:lstrip=3)',
      `refs/remotes/origin/${pattern}`
    )
  );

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

/** Pull requests in any state from each backport branch, by branch. */
const backportPullRequests = (branch) =>
  Object.fromEntries(
    JSON.parse(
      gh(
        'pr',
        'list',
        '--state',
        'all',
        '--base',
        branch,
        '--limit',
        '1000',
        '--json',
        'headRefName,state'
      )
    ).map(({ headRefName, state }) => [headRefName, state])
  );

const conflictedPullRequests = (branch, prs) =>
  prs.filter((pr) =>
    gh(
      'api',
      `repos/{owner}/{repo}/issues/${pr}/comments`,
      '--paginate',
      '--jq',
      `.[] | select(.user.login == "${BOT}") | .body`
    ).includes(conflictMarker(branch))
  );

/**
 * Opens `branch` at `tag` when it does not exist. A branch that exists but lacks `tag` is missing a release `main`
 * made on its line; patches picked onto it would release that version again, so this stops.
 */
const ensureBranch = (branch, tag, dryRun) => {
  if (remoteBranches(branch).includes(branch)) {
    try {
      git('merge-base', '--is-ancestor', tag, `origin/${branch}`);
    } catch {
      throw new Error(
        `${branch} does not contain ${tag}, which main released on its line; patches picked onto it would release that version again. A maintenance branch opens at its line's latest release; see RELEASING.md.`
      );
    }
    return;
  }
  console.log('Opening %s at %s', branch, tag);
  if (dryRun) {
    return;
  }
  gh(
    'api',
    'repos/{owner}/{repo}/git/refs',
    '-f',
    `ref=refs/heads/${branch}`,
    '-f',
    `sha=${git('rev-list', '-1', tag)}`
  );
  git('fetch', '--quiet', 'origin', `${branch}:refs/remotes/origin/${branch}`);
};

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

const openPullRequest = ({ branch, hash, pr, head, subject }) => {
  gh(
    'pr',
    'create',
    '--base',
    branch,
    '--head',
    head,
    '--title',
    subject,
    '--body',
    `Backports ${pr === undefined ? hash : `#${pr}`} to \`${branch}\` for the next \`${branch}.x\` patch. Opened by \`backport.yml\`.`
  );
  gh('workflow', 'run', 'ci.yml', '--ref', head);
};

/** Opens a backport pull request for each patch `backportPlan` returns. */
export const backport = async ({ dryRun }) => {
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*');
  const branch = maintenanceBranchOf(tag);
  const commits = commitsSince(tag);
  const release = await releaseOf(commits, tag);
  console.log('main has a %s release since %s', release ?? 'no', tag);
  if (release !== 'minor' && release !== 'major') {
    return;
  }
  ensureBranch(branch, tag, dryRun);

  const patches = [];
  for (const commit of commits) {
    if ((await releaseOf([commit], tag)) === 'patch') {
      patches.push(commit);
    }
  }
  const exists = remoteBranches(branch).includes(branch);
  const options = {
    branch,
    release,
    patches,
    landed: exists ? git('log', '--format=%B', `${tag}..origin/${branch}`) : '',
    pullRequests: dryRun ? {} : backportPullRequests(branch),
    branches: remoteBranches(`backport/${branch}/`),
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
    console.log('%s (%s): %s', pick.head, pick.action, pick.subject);
    if (dryRun) {
      continue;
    }
    if (pick.action === 'pick') {
      git('switch', '--quiet', '-C', pick.head, `origin/${branch}`);
      try {
        git('cherry-pick', '-x', pick.hash);
      } catch {
        git('cherry-pick', '--abort');
        reportConflict({ branch, ...pick });
        continue;
      }
      git('push', 'origin', pick.head);
    }
    openPullRequest({ branch, ...pick });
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
  if (command !== 'backport') {
    throw new Error('Usage: node scripts/maintenance.js backport [--dry-run]');
  }
  await backport({ dryRun: values['dry-run'] });
}
