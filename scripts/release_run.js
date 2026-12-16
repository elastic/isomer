/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Runs **Publish a Release** on a branch and reports what it did, for the runbooks in RELEASING.md.
 *
 * Usage:
 *   node scripts/release_run.js --ref <branch> [--publish]   dispatch a dry run, or a real one, and follow it
 *   node scripts/release_run.js --run <id> [--publish]       follow a run already dispatched
 *
 * It follows the run it dispatched, never the newest one listed, and exits non-zero unless the outcome is certain:
 * the run passed, its log says what semantic-release did, and the version's tag agrees.
 */

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const WORKFLOW = 'release.yml';
const NO_RELEASE =
  'There are no relevant changes, so no new version is released.';

/** The run ID in `gh workflow run`'s output, or `undefined` when it printed no run URL. */
export const runIdFrom = (output) => /\/actions\/runs\/(\d+)/.exec(output)?.[1];

/** The version a release run's log reports, `undefined` when it says nothing releases, and an error otherwise. */
export const versionFrom = (log, id = '<id>') => {
  const version = /[Tt]he next release version is (\d+\.\d+\.\d+)/.exec(
    log
  )?.[1];
  if (version !== undefined) {
    return version;
  }
  if (log.includes(NO_RELEASE)) {
    return undefined;
  }
  throw new Error(
    `Run ${id} passed, but its log reports neither a version nor that nothing releases. Read it with \`gh run view ${id} --log\`.`
  );
};

const resume = (dryRun) =>
  `node scripts/release_run.js --run <id>${dryRun ? '' : ' --publish'}`;

/**
 * Dispatches the workflow and returns its run ID. When `gh` prints no run URL, it is the one new
 * `workflow_dispatch` run on `ref` by this user that was not listed before dispatching.
 */
export const dispatch = async (
  { ref, dryRun },
  { gh, sleep, attempts = 12 }
) => {
  const user = gh(['api', 'user', '--jq', '.login']).trim();
  const listRuns = () =>
    gh([
      'run',
      'list',
      '--workflow',
      WORKFLOW,
      '--event',
      'workflow_dispatch',
      '--branch',
      ref,
      '--user',
      user,
      '--limit',
      '50',
      '--json',
      'databaseId',
      '--jq',
      '.[].databaseId',
    ])
      .split('\n')
      .filter(Boolean);
  const before = new Set(listRuns());
  const id = runIdFrom(
    gh(['workflow', 'run', WORKFLOW, '--ref', ref, '-f', `dry_run=${dryRun}`])
  );
  if (id !== undefined) {
    return id;
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    await sleep(5000);
    const runs = listRuns().filter((run) => !before.has(run));
    if (runs.length === 1) {
      return runs[0];
    }
    if (runs.length > 1) {
      throw new Error(
        `Dispatched, but runs ${runs.join(', ')} are all new on ${ref}. Do not dispatch again: pick yours in the Actions tab and run \`${resume(dryRun)}\`.`
      );
    }
  }
  throw new Error(
    `Dispatched, but no new run on ${ref} appeared. Do not dispatch again: find it with \`gh run list --workflow ${WORKFLOW} --event workflow_dispatch --branch ${ref} --user ${user}\` and run \`${resume(dryRun)}\`.`
  );
};

/** Waits for the run to pass, then returns what it did. Throws unless the run's log and the tags agree. */
export const report = (id, { dryRun }, { gh, git }) => {
  gh(['run', 'watch', id, '--exit-status'], { inherit: true });
  const version = versionFrom(gh(['run', 'view', id, '--log']), id);
  if (version === undefined) {
    return dryRun ? 'Nothing to release.' : 'Nothing was released.';
  }
  const tagged =
    git(['ls-remote', '--tags', 'origin', `refs/tags/v${version}`]).trim() !==
    '';
  if (dryRun && tagged) {
    throw new Error(
      `v${version} is already released, so this release would fail. See "Release a patch" in RELEASING.md.`
    );
  }
  if (!dryRun && !tagged) {
    throw new Error(
      `Run ${id} passed, but v${version} is not tagged. Read its log with \`gh run view ${id} --log\`.`
    );
  }
  return dryRun ? `Next release: ${version}` : `Published ${version}.`;
};

/** Runs a command, returning its stdout and stderr together, or inheriting both. Throws when it exits non-zero. */
const exec =
  (command) =>
  (args, { inherit = false } = {}) => {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: inherit ? 'inherit' : 'pipe',
    });
    if (result.error !== undefined) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(
        `\`${command} ${args.join(' ')}\` exited ${result.status}${inherit ? '' : `: ${result.stderr.trim()}`}`
      );
    }
    return inherit ? '' : `${result.stdout}${result.stderr}`;
  };

const main = async () => {
  const { values } = parseArgs({
    options: {
      publish: { type: 'boolean', default: false },
      ref: { type: 'string' },
      run: { type: 'string' },
    },
  });
  if ((values.ref === undefined) === (values.run === undefined)) {
    throw new Error('Pass exactly one of --ref <branch> or --run <id>.');
  }
  const options = { dryRun: !values.publish };
  const deps = {
    gh: exec('gh'),
    git: exec('git'),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
  const id =
    values.run ?? (await dispatch({ ...options, ref: values.ref }, deps));
  console.log(`Run ${id}`);
  console.log(report(id, options, deps));
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
