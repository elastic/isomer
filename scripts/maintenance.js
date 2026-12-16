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
 * What to do on `branch` for the patches since `main`'s last release, oldest first. There is nothing while `main`
 * releases its patches itself. Otherwise each patch is picked onto its own backport branch (`pick`), or gets the
 * pull request an earlier run pushed its branch without (`open`), unless it is already on the branch (by
 * `git cherry-pick -x` trailer or pull request number), its backport has a pull request in any state, so closing
 * one drops it, or a conflict was reported for it.
 * A patch reverted later on `main` is never picked: its open backport pull request is closed (`close`), and the
 * revert is backported only when the branch has the patch.
 * `pullRequests` holds the backport pull requests from this repository, by head branch.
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
  const picks = patches.map(({ hash, message }) => {
    const subject = message.split('\n')[0];
    const pr = pullRequestOf(subject);
    return {
      hash,
      subject,
      pr,
      head: `backport/${branch}/${pr === undefined ? hash.slice(0, 12) : `pr-${pr}`}`,
      reverts: revertedBy(message),
    };
  });
  const byHash = new Map(picks.map((pick) => [pick.hash, pick]));
  const revertOf = new Map(
    picks.flatMap((pick) =>
      pick.reverts
        .filter((hash) => byHash.has(hash))
        .map((hash) => [hash, pick])
    )
  );
  const onBranch = ({ hash, pr, head }) =>
    landed.includes(`cherry picked from commit ${hash}`) ||
    (pr !== undefined && landed.includes(`(#${pr})`)) ||
    pullRequests[head]?.state === 'MERGED';

  return picks.flatMap((pick) => {
    const revert = revertOf.get(pick.hash);
    if (revert !== undefined) {
      return pullRequests[pick.head]?.state === 'OPEN'
        ? [{ ...pick, action: 'close', revert }]
        : [];
    }
    const target = pick.reverts.map((hash) => byHash.get(hash)).find(Boolean);
    if (
      (target !== undefined && !onBranch(target)) ||
      onBranch(pick) ||
      Object.hasOwn(pullRequests, pick.head) ||
      (pick.pr !== undefined && conflicted.includes(pick.pr))
    ) {
      return [];
    }
    return [
      { ...pick, action: branches.includes(pick.head) ? 'open' : 'pick' },
    ];
  });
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

/** Pull requests in any state from this repository's backport branches into `branch`, by head branch. */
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
        'headRefName,headRefOid,isCrossRepository,number,state'
      )
    )
      .filter(
        ({ headRefName, isCrossRepository }) =>
          !isCrossRepository && headRefName.startsWith(`backport/${branch}/`)
      )
      .map(({ headRefName, headRefOid, number, state }) => [
        headRefName,
        { number, sha: headRefOid, state },
      ])
  );

/** Whether `ci` has run on `sha` of `head`, by any event. */
const checked = (head, sha) =>
  JSON.parse(
    gh(
      'run',
      'list',
      '--workflow',
      'ci.yml',
      '--branch',
      head,
      '--limit',
      '100',
      '--json',
      'headSha'
    )
  ).some(({ headSha }) => headSha === sha);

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

/** A pull request opened with the workflow's token starts no `ci` run, so this starts one; see `ci`'s `statuses` job. */
const startChecks = (head) => gh('workflow', 'run', 'ci.yml', '--ref', head);

const closePullRequest = ({ revert, pullRequests, head }) =>
  gh(
    'pr',
    'close',
    String(pullRequests[head].number),
    '--comment',
    `${revert.pr === undefined ? revert.hash : `#${revert.pr}`} reverted this patch on \`main\`, so it is not backported.`
  );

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
  startChecks(head);
};

/**
 * Carries out `backportPlan`, then starts `ci` on any open backport pull request whose head commit it has not run
 * on, as when starting it failed. The maintenance branch is opened or checked only when there is a patch to pick.
 */
export const backport = async ({ dryRun }) => {
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*');
  const branch = maintenanceBranchOf(tag);
  const commits = commitsSince(tag);
  const release = await releaseOf(commits, tag);
  console.log('main has a %s release since %s', release ?? 'no', tag);
  if (release !== 'minor' && release !== 'major') {
    return;
  }

  const patches = [];
  for (const commit of commits) {
    if ((await releaseOf([commit], tag)) === 'patch') {
      patches.push(commit);
    }
  }
  const exists = remoteBranches(branch).includes(branch);
  const pullRequests = dryRun ? {} : backportPullRequests(branch);
  const options = {
    branch,
    release,
    patches,
    landed: exists ? git('log', '--format=%B', `${tag}..origin/${branch}`) : '',
    pullRequests,
    branches: remoteBranches(`backport/${branch}/`),
    conflicted: [],
  };
  const candidates = backportPlan(options).flatMap(({ pr }) => pr ?? []);
  const plan = backportPlan({
    ...options,
    conflicted: dryRun ? [] : conflictedPullRequests(branch, candidates),
  });
  console.log(
    '%d backport actions for %d patches on %s',
    plan.length,
    patches.length,
    branch
  );
  if (plan.some(({ action }) => action !== 'close')) {
    ensureBranch(branch, tag, dryRun);
  }

  for (const step of plan) {
    console.log('%s (%s): %s', step.head, step.action, step.subject);
    if (dryRun) {
      continue;
    }
    if (step.action === 'close') {
      closePullRequest({ ...step, pullRequests });
      pullRequests[step.head].state = 'CLOSED';
      continue;
    }
    if (step.action === 'pick') {
      git('switch', '--quiet', '-C', step.head, `origin/${branch}`);
      try {
        git('cherry-pick', '-x', step.hash);
      } catch {
        git('cherry-pick', '--abort');
        reportConflict({ branch, ...step });
        continue;
      }
      git('push', 'origin', step.head);
    }
    openPullRequest({ branch, ...step });
  }

  for (const [head, { sha, state }] of Object.entries(pullRequests)) {
    if (state === 'OPEN' && !checked(head, sha)) {
      console.log('%s: starting ci on %s', head, sha.slice(0, 12));
      startChecks(head);
    }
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
