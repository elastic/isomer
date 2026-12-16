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
 * It follows only the run `gh workflow run` reports creating, and exits non-zero unless the outcome is certain: the
 * run passed, its latest attempt's `release-result-<attempt>` artifact shows the mode asked for and what semantic-release did, and the version's
 * tag agrees.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const WORKFLOW = 'release.yml';
const ARTIFACT = 'release-result';

/** The run ID in `gh workflow run`'s output, or `undefined` when it printed no run URL. */
export const runIdFrom = (output) => /\/actions\/runs\/(\d+)/.exec(output)?.[1];

/** Whether `git ls-remote` stdout lists exactly `refs/tags/<tag>`. */
export const hasTag = (stdout, tag) =>
  stdout.split('\n').some((line) => line.split('\t')[1] === `refs/tags/${tag}`);

/**
 * What a run did, from the `release-result-<attempt>` artifact the workspace plugin writes: `{ dryRun, version, published }`,
 * with `version` null when nothing releases. Throws unless it has that shape.
 */
export const resultOf = (json, id) => {
  const result = JSON.parse(json);
  const version = result.version;
  if (
    typeof result.dryRun !== 'boolean' ||
    !(version === null || /^\d+\.\d+\.\d+$/.test(version)) ||
    (version !== null && typeof result.published !== 'boolean')
  ) {
    throw new Error(
      `Run ${id}'s ${ARTIFACT} artifact is not a release result: ${json.trim()}`
    );
  }
  return result;
};

/** Downloads the `release-result-<attempt>` artifact of run `id` and returns its contents. */
const downloadResult = (id, attempt, gh) => {
  const dir = mkdtempSync(join(tmpdir(), 'release-result-'));
  try {
    gh([
      'run',
      'download',
      id,
      '--name',
      `${ARTIFACT}-${attempt}`,
      '--dir',
      dir,
    ]);
    return readFileSync(join(dir, 'release-result.json'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const resume = (id, dryRun) =>
  `node scripts/release_run.js --run ${id}${dryRun ? '' : ' --publish'}`;

/** Dispatches the workflow and returns the run ID `gh` reports. Without one, it says how to resume instead. */
export const dispatch = ({ ref, dryRun }, { gh }) => {
  const id = runIdFrom(
    gh(['workflow', 'run', WORKFLOW, '--ref', ref, '-f', `dry_run=${dryRun}`], {
      stderr: true,
    })
  );
  if (id === undefined) {
    throw new Error(
      `Dispatched on ${ref}, but \`gh\` reported no run. Do not dispatch again: open the run you started in the Actions tab (Publish a Release, branch ${ref}) and follow it with \`${resume('<id>', dryRun)}\`.`
    );
  }
  return id;
};

/** How many times a run may be rerun while it is followed before this gives up. */
const MAX_WATCHES = 5;

/**
 * Watches run `id` until its latest attempt has finished, and returns that attempt's number once it passed. The
 * attempt, its status and its conclusion are read together: a rerun can start after `gh run watch` returns, and its
 * artifact is downloadable before it finishes, so an attempt still running is watched again rather than read.
 */
export const settledAttempt = (id, gh) => {
  for (let watch = 0; watch < MAX_WATCHES; watch += 1) {
    gh(['run', 'watch', id, '--exit-status'], { inherit: true });
    const { attempt, status, conclusion } = JSON.parse(
      gh(['run', 'view', id, '--json', 'attempt,status,conclusion'])
    );
    if (!Number.isInteger(attempt)) {
      throw new Error(`Run ${id} reports no attempt number: ${attempt}`);
    }
    if (status !== 'completed') {
      continue;
    }
    if (conclusion !== 'success') {
      throw new Error(`Run ${id}'s attempt ${attempt} ended ${conclusion}.`);
    }
    return attempt;
  }
  throw new Error(
    `Run ${id} was rerun ${MAX_WATCHES} times while it was followed; it has no settled attempt.`
  );
};

/** Waits for the run to pass, then returns what it did. Throws unless its result and the tags agree with `dryRun`. */
export const report = (
  id,
  { dryRun },
  { gh, git, readResult = (run, attempt) => downloadResult(run, attempt, gh) }
) => {
  const attempt = settledAttempt(id, gh);
  const outcome = resultOf(readResult(id, attempt), id);
  if (outcome.dryRun !== dryRun) {
    throw new Error(
      `Run ${id} was ${outcome.dryRun ? 'a dry run' : 'a real release'}. Follow it with \`${resume(id, outcome.dryRun)}\`.`
    );
  }
  if (outcome.version === null) {
    return dryRun ? 'Nothing to release.' : 'Nothing was released.';
  }
  const tag = `v${outcome.version}`;
  const tagged = hasTag(
    git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]),
    tag
  );
  if (dryRun) {
    if (tagged) {
      throw new Error(
        `${tag} is already released, so this release would fail. See "Release a patch" in RELEASING.md.`
      );
    }
    return `Next release: ${outcome.version}`;
  }
  if (!outcome.published || !tagged) {
    throw new Error(
      `Run ${id} passed, but ${outcome.published ? `${tag} is not on origin` : `it did not publish ${outcome.version}`}. Read its log with \`gh run view ${id} --log\`.`
    );
  }
  return `Published ${outcome.version}.`;
};

/**
 * Runs a command and returns its stdout, with stderr appended when `stderr` is set, or inherits both. Throws when it
 * exits non-zero.
 */
const exec =
  (command) =>
  (args, { inherit = false, stderr = false } = {}) => {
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
    if (inherit) {
      return '';
    }
    return stderr ? `${result.stdout}${result.stderr}` : result.stdout;
  };

const main = () => {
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
  const deps = { gh: exec('gh'), git: exec('git') };
  let id = values.run;
  if (id === undefined) {
    try {
      id = dispatch({ ...options, ref: values.ref }, deps);
    } catch (error) {
      if (/reported no run/.test(error.message)) {
        throw error;
      }
      throw new Error(
        `${error.message}\nThe dispatch may still have started a run. Check the Actions tab before dispatching again, and follow a run there with \`${resume('<id>', options.dryRun)}\`.`
      );
    }
  }
  console.log(`Run ${id}`);
  try {
    console.log(report(id, options, deps));
  } catch (error) {
    throw new Error(
      error.message.includes('Follow it with')
        ? error.message
        : `${error.message}\nRun ${id} is dispatched: do not dispatch again. Follow it with \`${resume(id, options.dryRun)}\`.`
    );
  }
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
