/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Publishes a prerelease of every non-private workspace package from the built checkout under the `next` dist-tag,
 * with no git tag or commit. Every package shares one snapshot version, so `pnpm publish` turns each `workspace:`
 * dependency and peer into that version and an `@next` set installs as one consistent build of `main`.
 *
 * Usage: `node scripts/publish_snapshot.js [--dry-run]`, after `pnpm build`.
 * `node scripts/publish_snapshot.js --since-next` prints `ships=true` or `ships=false` for `$GITHUB_OUTPUT`: whether
 * `HEAD` changes a published package since the commit `@next` was built from.
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import {
  highestReleaseTag,
  publishPackages,
  setVersion,
  shipsSince,
} from './semantic_release_workspace.js';
import { repoRoot, workspacePackages } from './workspace_packages.js';

export const SNAPSHOT_TAG = 'next';

const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/**
 * `<release + 1 patch>-main.<UTC commit time>.g<short sha>`: after the release it builds on, before any later one,
 * ordered by commit time. The `g` keeps an all-digit sha from being a numeric identifier with a leading zero.
 */
export const snapshotVersion = ({ releaseTag, sha, time }) => {
  const match = RELEASE_TAG.exec(releaseTag);
  if (match === null) {
    throw new Error(`${releaseTag} is not a release tag`);
  }
  const [, major, minor, patch] = match;
  const stamp = new Date(time).toISOString().replace(/\D/g, '').slice(0, 14);
  return `${major}.${minor}.${Number(patch) + 1}-main.${stamp}.g${sha.slice(0, 7)}`;
};

const SNAPSHOT_SHA = /-main\.\d{14}\.g([0-9a-f]+)$/;

/**
 * The commit every package's `next` version was built from, or `undefined` when a package has none or they
 * disagree, as after a snapshot that published only some packages.
 */
export const snapshotBase = (versions) => {
  const shas = new Set(
    versions.map((version) => SNAPSHOT_SHA.exec(version ?? '')?.[1])
  );
  return shas.size === 1 ? [...shas][0] : undefined;
};

const git = (...args) =>
  execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();

/** The `next` version of `name` on npm, or `undefined` when npm has none. */
const nextVersion = async (name) => {
  const response = await fetch(
    `https://registry.npmjs.org/-/package/${name.replaceAll('/', '%2f')}/dist-tags`
  );
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`npm answered ${response.status} for ${name}'s dist-tags`);
  }
  return (await response.json())[SNAPSHOT_TAG];
};

const resolveCommit = (rev) => {
  try {
    return git('rev-parse', '--verify', '--quiet', `${rev}^{commit}`);
  } catch {
    return undefined;
  }
};

/** Whether `ancestor` is `descendant` or one of its ancestors. */
const isAncestor = (ancestor, descendant) => {
  try {
    git('merge-base', '--is-ancestor', ancestor, descendant);
    return true;
  } catch (error) {
    if (error.status === 1) {
      return false;
    }
    throw error;
  }
};

/**
 * Whether `HEAD` changes a published package since the commit `@next` was built from. Judging against `@next`
 * rather than the previous push retries a snapshot that failed or was skipped. A `HEAD` that `@next` already
 * contains never ships, so a late run cannot move `next` back.
 */
export const shipsSinceNext = async () => {
  const versions = await Promise.all(
    workspacePackages()
      .filter(({ manifest }) => manifest.private !== true)
      .map(({ manifest }) => nextVersion(manifest.name))
  );
  const base = snapshotBase(versions);
  const commit = base === undefined ? undefined : resolveCommit(base);
  if (commit === undefined) {
    return true;
  }
  return !isAncestor('HEAD', commit) && shipsSince(commit);
};

/** Versions every workspace manifest as the snapshot and publishes. The manifests stay rewritten; CI checkouts are throwaway. */
export const publishSnapshot = ({ dryRun }) => {
  const version = snapshotVersion({
    // The highest release, not the nearest: a maintenance branch's patch is not reachable from `main`.
    releaseTag: highestReleaseTag(),
    sha: git('rev-parse', 'HEAD'),
    time: git('show', '-s', '--format=%cI', 'HEAD'),
  });
  setVersion(version);
  console.log('Publishing %s under %s', version, SNAPSHOT_TAG);
  publishPackages(SNAPSHOT_TAG, dryRun);
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      'dry-run': { default: false, type: 'boolean' },
      'since-next': { default: false, type: 'boolean' },
    },
  });
  if (values['since-next']) {
    console.log(`ships=${await shipsSinceNext()}`);
  } else {
    publishSnapshot({ dryRun: values['dry-run'] });
  }
}
