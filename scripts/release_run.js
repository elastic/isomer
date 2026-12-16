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
 * run passed, its log shows the mode asked for and what semantic-release did, and the version's tag agrees.
 */

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const WORKFLOW = 'release.yml';
const NO_RELEASE =
  'There are no relevant changes, so no new version is released.';
const STARTED =
  /Run automated release from branch \S+ on repository \S+( in dry-run mode)?/;

/** The run ID in `gh workflow run`'s output, or `undefined` when it printed no run URL. */
export const runIdFrom = (output) => /\/actions\/runs\/(\d+)/.exec(output)?.[1];

/** Whether `git ls-remote` stdout lists exactly `refs/tags/<tag>`. */
export const hasTag = (stdout, tag) =>
  stdout.split('\n').some((line) => line.split('\t')[1] === `refs/tags/${tag}`);

/**
 * What a passed release run's log shows: whether it ran in dry-run mode, the version it released or would, and
 * whether it tagged and published it. Throws unless the log says which.
 */
export const outcomeOf = (log, id) => {
  const started = STARTED.exec(log);
  if (started === null) {
    throw new Error(
      `Run ${id}'s log does not show semantic-release starting. Read it with \`gh run view ${id} --log\`.`
    );
  }
  const dryRun = started[1] !== undefined;
  const version = /[Tt]he next release version is (\d+\.\d+\.\d+)/.exec(
    log
  )?.[1];
  if (version === undefined) {
    if (!log.includes(NO_RELEASE)) {
      throw new Error(
        `Run ${id} passed, but its log reports neither a version nor that nothing releases. Read it with \`gh run view ${id} --log\`.`
      );
    }
    return { dryRun };
  }
  const published =
    log.includes(`Created tag v${version}`) &&
    log.includes(`Published release ${version} `);
  return { dryRun, published, version };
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

/** Waits for the run to pass, then returns what it did. Throws unless its log and the tags agree with `dryRun`. */
export const report = (id, { dryRun }, { gh, git }) => {
  gh(['run', 'watch', id, '--exit-status'], { inherit: true });
  const outcome = outcomeOf(gh(['run', 'view', id, '--log']), id);
  if (outcome.dryRun !== dryRun) {
    throw new Error(
      `Run ${id} was ${outcome.dryRun ? 'a dry run' : 'a real release'}. Follow it with \`${resume(id, outcome.dryRun)}\`.`
    );
  }
  if (outcome.version === undefined) {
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
      `Run ${id} passed, but ${outcome.published ? `${tag} is not on origin` : `its log does not show it tagging and publishing ${outcome.version}`}. Read it with \`gh run view ${id} --log\`.`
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
