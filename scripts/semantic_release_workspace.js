/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The semantic-release plugin for the workspace: commit analysis and notes over only the commits that change a
 * published package, one version for every package, and `pnpm publish` so `workspace:` ranges resolve.
 * The commit analyzer and notes generator load lazily, so the snapshot gate in `release.yml` runs without an install.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { repoRoot, workspacePackages } from './workspace_packages.js';

/** Root files that shape every published package's build output. */
export const BUILD_INPUTS = ['tsconfig.base.json'];

const inPublishedFolder = (path, folders) =>
  folders.some((folder) =>
    posix.normalize(path).startsWith(`packages/${folder}/`)
  );

/** Root JSON files whose change counts only when the slice a published build reads from them changes. */
export const BUILD_SLICES = {
  'package.json': ({ scripts = {} }) =>
    Object.entries(scripts)
      .filter(([name]) => name === 'build' || name.startsWith('build:'))
      .sort(),
};

/** Folders of every package that is not `private` in any of `packageSets`. */
export const publishedFolders = (...packageSets) => [
  ...new Set(
    packageSets
      .flat()
      .filter(({ manifest }) => manifest.private !== true)
      .map(({ folder }) => folder)
  ),
];

/**
 * Package files that never count. `THIRD_PARTY_LICENSES.md` lists the whole repo's build closure, so any dependency
 * change rewrites every package's copy. `isomer-bench.config.cjs` and `bench/` drive the benchmarks; a package
 * neither builds nor packs them.
 */
const unshipped = (file) =>
  file.endsWith('/THIRD_PARTY_LICENSES.md') ||
  /^packages\/[^/]+\/(?:isomer-bench\.config\.cjs$|bench\/)/.test(
    posix.normalize(file)
  );

/**
 * Whether a change to `files` alters a package published from `folders`.
 * `read(file, side)` returns a root file's text `'before'` or `'after'` the change, or `undefined` when absent.
 */
export const shipsChange = (files, folders, read) =>
  files.some((file) => {
    if (Object.hasOwn(BUILD_SLICES, file)) {
      const slice = (side) =>
        JSON.stringify(
          BUILD_SLICES[file](JSON.parse(read(file, side) ?? '{}'), folders)
        );
      return slice('before') !== slice('after');
    }
    return (
      !unshipped(file) &&
      (inPublishedFolder(file, folders) || BUILD_INPUTS.includes(file))
    );
  });

const git = (cwd, args) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const readAt = (cwd, rev, path) => {
  try {
    return git(cwd, ['show', `${rev}:${path}`]);
  } catch {
    return undefined;
  }
};

const packagesAt = (cwd, rev) =>
  git(cwd, ['ls-tree', '-d', '--name-only', rev, 'packages/'])
    .split('\n')
    .filter(Boolean)
    .map((path) => posix.basename(path))
    .flatMap((folder) => {
      const manifest = readAt(cwd, rev, `packages/${folder}/package.json`);
      return manifest === undefined
        ? []
        : [{ folder, manifest: JSON.parse(manifest) }];
    });

/** Folders published now or at `rev`, so removing or privatizing a package still counts. */
const foldersSince = (cwd, rev) =>
  publishedFolders(
    workspacePackages(cwd),
    rev === undefined ? [] : packagesAt(cwd, rev)
  );

const shipsBetween = (cwd, from, to, folders) =>
  shipsChange(
    // Without renames, a moved file lists its old path as well as its new one.
    git(cwd, ['diff', '--no-renames', '--name-only', from, to])
      .split('\n')
      .filter(Boolean),
    folders,
    (file, side) => readAt(cwd, side === 'before' ? from : to, file)
  );

/** Whether `HEAD` changes a published package since `rev`; true when `rev` is empty or unknown, as on a first push. */
export const shipsSince = (rev, cwd = repoRoot) => {
  try {
    git(cwd, ['cat-file', '-e', `${rev}^{commit}`]);
  } catch {
    return true;
  }
  return shipsBetween(cwd, rev, 'HEAD', foldersSince(cwd, rev));
};

/** The tree with no files, which a root commit's diff starts from. */
const emptyTree = (cwd) =>
  execFileSync('git', ['hash-object', '-t', 'tree', '--stdin'], {
    cwd,
    encoding: 'utf-8',
    input: '',
  }).trim();

/** A commit's first parent, or the empty tree for a root commit. */
const firstParentOf = (cwd, hash) =>
  git(cwd, ['log', '-1', '--format=%P', hash]).trim().split(' ')[0] ||
  emptyTree(cwd);

/** Commits since the last release that change a published package, judged on each one's first-parent diff. */
const releasableCommits = ({ commits, cwd, lastRelease }) => {
  const folders = foldersSince(cwd, lastRelease?.gitHead);
  return commits.filter(({ hash }) =>
    shipsBetween(cwd, firstParentOf(cwd, hash), hash, folders)
  );
};

const FRESH_DRY_RUN =
  'Run a fresh dry run, then dispatch the release with the sha and version from its job summary.';

/** Appends Markdown `lines` to the job summary, when the run has one. */
const summarize = ({ GITHUB_STEP_SUMMARY: path } = {}, lines) => {
  if (path) {
    appendFileSync(path, `${lines.join('\n')}\n`);
  }
};

/**
 * The dry run a dispatch ships, from `release.yml`'s `sha` and `version` inputs, or `undefined` when it names none.
 * A live release must name one. `release.yml` checks it first in a dry run of the same checkout: semantic-release adds
 * an existing tag to a new channel, and runs the `addChannel` hooks, before it calculates the next version, so only a
 * dry run can check the version before anything is written.
 */
const reviewedRelease = ({ env = {}, options }) => {
  const sha = env.RELEASE_SHA?.trim();
  const version = env.RELEASE_VERSION?.trim();
  if (sha && version) {
    return { sha, version };
  }
  if (sha || version || !options?.dryRun) {
    throw new Error(
      `A release needs the sha and version of the dry run it ships. ${FRESH_DRY_RUN}`
    );
  }
  return undefined;
};

/** Stops before any analysis when the checkout is not the reviewed commit, so a branch that advanced releases nothing. */
export const verifyConditions = (
  _pluginConfig,
  { cwd = repoRoot, env, options }
) => {
  const reviewed = reviewedRelease({ env, options });
  if (reviewed === undefined) {
    return;
  }
  const { sha } = reviewed;
  const head = git(cwd, ['rev-parse', 'HEAD']).trim();
  if (head !== sha) {
    throw new Error(
      `The dry run was of ${sha}, but this run checked out ${head}. ${FRESH_DRY_RUN}`
    );
  }
};

/** `@semantic-release/commit-analyzer`, over only the commits that change a published package. */
export const analyzeCommits = async (pluginConfig, context) => {
  const { analyzeCommits: analyze } =
    await import('@semantic-release/commit-analyzer');
  const commits = releasableCommits(context);
  context.logger.log(
    'Analyzing %d of %d commits; the rest change no published package',
    commits.length,
    context.commits.length
  );
  const type = await analyze(pluginConfig, { ...context, commits });
  if (!type) {
    const reviewed = reviewedRelease(context);
    if (reviewed !== undefined) {
      throw new Error(
        `The dry run proposed ${reviewed.version}, but this run finds nothing to release. ${FRESH_DRY_RUN}`
      );
    }
    summarize(context.env, [
      '### Nothing to release',
      '',
      `No commit on \`${context.branch?.name}\` since ${context.lastRelease?.gitTag || 'the first commit'} releases a published package, so this run tagged and published nothing.`,
    ]);
  }
  return type;
};

/** `@semantic-release/release-notes-generator`, over the same commits as {@link analyzeCommits}. */
export const generateNotes = async (pluginConfig, context) => {
  const { generateNotes: generate } =
    await import('@semantic-release/release-notes-generator');
  return generate(pluginConfig, {
    ...context,
    commits: releasableCommits(context),
  });
};

/** Writes `version` into every workspace manifest, so `pnpm publish` resolves each `workspace:` range to it. */
export const setVersion = (version, packages = workspacePackages()) => {
  for (const { dir, manifest } of packages) {
    writeFileSync(
      join(dir, 'package.json'),
      `${JSON.stringify({ ...manifest, version }, null, 2)}\n`
    );
  }
};

/**
 * Publishes every workspace package under npm dist-tag `tag`.
 * `pnpm -r publish` skips private packages and any already on the registry at its version, so a rerun publishes the rest.
 */
export const publishPackages = (tag, dryRun = false) => {
  execFileSync(
    'pnpm',
    [
      '-r',
      'publish',
      '--access',
      'public',
      '--tag',
      tag,
      '--no-git-checks',
      ...(dryRun ? ['--dry-run'] : []),
    ],
    { stdio: 'inherit', cwd: repoRoot }
  );
};

export const prepare = (_pluginConfig, { nextRelease }) =>
  setVersion(nextRelease.version);

/** The highest `vX.Y.Z` tag on any branch. */
export const highestReleaseTag = (cwd = repoRoot) =>
  git(cwd, ['tag', '--list', 'v[0-9]*', '--sort=-v:refname'])
    .split('\n')
    .find((tag) => /^v\d+\.\d+\.\d+$/.test(tag));

/** A maintenance branch, named for the minor it patches: `0.6`. */
export const MAINTENANCE_BRANCH = /^(\d+)\.(\d+)$/;

/**
 * Stops a maintenance branch releasing anything but a patch to its minor. semantic-release does this itself once
 * `main` has released past the branch, but before then the branch releases as a release branch, which accepts any.
 * A live release must also calculate the version its dry run proposed; semantic-release runs this before it creates
 * the tag. A dry run writes what a live release must match to the job summary.
 */
export const verifyRelease = (
  _pluginConfig,
  { branch, env = {}, nextRelease, options }
) => {
  const match = MAINTENANCE_BRANCH.exec(branch.name);
  if (
    match !== null &&
    !nextRelease.version.startsWith(`${match[1]}.${match[2]}.`)
  ) {
    throw new Error(
      `${nextRelease.version} is not a patch to ${branch.name}: a maintenance branch takes only fixes; land features on main.`
    );
  }
  const reviewed = reviewedRelease({ env, options });
  if (reviewed !== undefined) {
    if (
      nextRelease.version !== reviewed.version ||
      nextRelease.gitHead !== reviewed.sha
    ) {
      throw new Error(
        `The dry run proposed ${reviewed.version} at ${reviewed.sha}, but this run calculated ${nextRelease.version} at ${nextRelease.gitHead}. ${FRESH_DRY_RUN}`
      );
    }
    return;
  }
  summarize(env, [
    `### Proposed release: ${nextRelease.version}`,
    '',
    `- Branch: \`${branch.name}\``,
    `- Commit: \`${nextRelease.gitHead}\``,
    `- Version: \`${nextRelease.version}\``,
    '',
    'To publish exactly this, once a maintainer asks:',
    '',
    '```sh',
    `gh workflow run release.yml --ref ${branch.name} -f dry_run=false -f sha=${nextRelease.gitHead} -f version=${nextRelease.version}`,
    '```',
  ]);
};

/**
 * The dist-tag a release publishes under: `latest` only while it is the highest release, so `latest` never moves
 * back. Otherwise its branch's channel, or `maintenance-<minor>` when a maintenance branch ran as the only release
 * branch and a later release has landed since. semantic-release has pushed the release's tag by now.
 */
export const distTagOf = ({ channel, gitTag, version }, highestTag) =>
  highestTag === gitTag
    ? 'latest'
    : (channel ?? `maintenance-${version.split('.').slice(0, 2).join('.')}`);

export const publish = (_pluginConfig, { nextRelease }) =>
  publishPackages(distTagOf(nextRelease, highestReleaseTag()));
