/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// `bench compare`: runs suites on two sides, alternating which goes first,
// then reports each side's medians and the change from the other to this one.
// The sides are this checkout and another checkout of this repository, each
// measured by its own `bench`; or two sets of pack configs, both measured by
// this checkout. It also checks that both sides draw every charts-pack example
// the same. Nothing here knows how either side is installed.

const { spawnSync } = require('node:child_process');
const { existsSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const PACKAGE = 'packages/isomer-benchmarks';
const OPTIONS = [
  '--against',
  '--config',
  '--against-config',
  '--runs',
  '--scenarios',
  '--write',
  '--json',
];
const LABELS = { a: 'Against', b: 'Here' };

/** What `bench <args>` prints as JSON in the checkout at `root`, run by that checkout's own CLI. */
const bench = (root, args) => {
  const run = spawnSync(
    process.execPath,
    [join(root, PACKAGE, 'cli/run.cjs'), ...args],
    { encoding: 'utf8', maxBuffer: 1 << 28 }
  );
  if (run.status !== 0) {
    throw new Error(
      `bench ${args.join(' ')} failed in ${root}:\n${
        run.stderr || run.error?.message || `stopped by ${run.signal}`
      }`
    );
  }
  return JSON.parse(run.stdout);
};

/** One side's environment over all its runs: changed if any run saw a change, or another commit. */
const environmentOf = (results) => {
  const [first] = results.map(({ environment }) => environment);
  return first.uncommitted === undefined
    ? first
    : {
        ...first,
        uncommitted: results.some(
          ({ environment: { commit, uncommitted } }) =>
            uncommitted || commit !== first.commit
        ),
      };
};

const commitOf = ({ commit, uncommitted }) =>
  commit === null
    ? 'no commit recorded'
    : `commit \`${commit.slice(0, 8)}\`${uncommitted === true ? ' with uncommitted changes' : ''}`;

/** Each pack a side measured, with the versions it loads of what it installs. */
const packsOf = (packs) =>
  packs
    .map(({ name, packages }) => {
      const versions = Object.entries(packages).map(
        ([each, version]) => `${each} ${version}`
      );
      return `\`${name}\`${versions.length === 0 ? '' : ` with ${versions.join(', ')}`}`;
    })
    .join(', ');

const compare = (
  args,
  { REPO, fromStart, helpers, option, options, runsOption, suiteOf }
) => {
  const {
    compareSummaries,
    comparisonToMarkdown,
    describeEnvironmentLine,
    parityProblems,
    summarize,
  } = helpers();

  const unknown = args.find(
    (arg) => arg.startsWith('--') && !OPTIONS.includes(arg)
  );
  if (unknown !== undefined) {
    throw new Error(
      `compare takes no ${unknown}; its options are ${OPTIONS.join(', ')}`
    );
  }
  const suiteNames =
    args[0] === undefined || args[0].startsWith('--')
      ? []
      : [...new Set(args[0].split(',').filter(Boolean))];
  if (suiteNames.length === 0) {
    throw new Error('compare: name the suites to run, such as load,charts');
  }
  const against = option(args, '--against', undefined);
  // Absolute, so the result names each file wherever it is read.
  const configs = {
    against: options(args, '--against-config').map(fromStart),
    here: options(args, '--config').map(fromStart),
  };
  const withConfigs = against === undefined;
  if (
    withConfigs
      ? configs.here.length === 0 || configs.against.length === 0
      : configs.here.length > 0 || configs.against.length > 0
  ) {
    throw new Error(
      'compare: give --against <checkout>, another checkout of this repository; or --config <file> with --against-config <file>, two pack configs for this checkout to measure'
    );
  }
  const roots = {
    against: withConfigs ? REPO : fromStart(against),
    here: REPO,
  };
  const configArgs = (side) =>
    configs[side].flatMap((file) => ['--config', file]);
  if (!existsSync(join(roots.against, PACKAGE, 'lib/cjs/index.js'))) {
    throw new Error(
      `--against ${against}: no built checkout of this repository is there; run \`pnpm install\` and \`pnpm build\` in it`
    );
  }
  const runs = runsOption(args, 5);
  // A suite whose results repeat exactly runs once per side.
  const suites = suiteNames.map((name) => {
    const { title, deterministic, usesConfigs } = suiteOf(name);
    if (withConfigs && !usesConfigs) {
      throw new Error(`${name} measures its own pack; it takes no --config`);
    }
    return { name, title, rounds: deterministic ? 1 : runs };
  });
  const scenarios = option(args, '--scenarios', undefined);

  // First, so a checkout too old to have `parity` stops the run before it measures.
  const drawn = {
    against: bench(roots.against, ['parity', ...configArgs('against')]).drawn,
    here: bench(roots.here, ['parity', ...configArgs('here')]).drawn,
  };
  const results = { against: {}, here: {} };
  for (let round = 0; round < runs; round += 1) {
    // Alternate which side goes first, so drift over the run falls on both.
    for (const side of round % 2 === 0
      ? ['against', 'here']
      : ['here', 'against']) {
      for (const { name, rounds } of suites) {
        if (round < rounds) {
          process.stderr.write(
            `round ${round + 1} of ${rounds}: ${name}, ${side === 'against' ? LABELS.a : LABELS.b}\n`
          );
          (results[side][name] ??= []).push(
            bench(roots[side], [
              name,
              '--runs',
              '1',
              '--json',
              ...(scenarios === undefined ? [] : ['--scenarios', scenarios]),
              ...configArgs(side),
            ])
          );
        }
      }
    }
  }

  const environments = {
    against: environmentOf(Object.values(results.against).flat()),
    here: environmentOf(Object.values(results.here).flat()),
  };
  const sections = suites.map(({ name, title, rounds }) => {
    // This side's rows and measures; one the other lacks has no median there, so no row.
    const [{ scenarios: rows, measures }] = results.here[name];
    const records = (side) => results[side][name].flatMap((each) => each.runs);
    const names = (side) =>
      results[side][name][0].scenarios.map((each) => each.name);
    return {
      suite: name,
      title,
      runsPerScenario: rounds,
      scenarios: rows,
      measures,
      onlyAgainst: names('against').filter(
        (each) => !names('here').includes(each)
      ),
      onlyHere: names('here').filter(
        (each) => !names('against').includes(each)
      ),
      runs: { against: records('against'), here: records('here') },
      comparison: compareSummaries(
        summarize(records('against'), rows, measures),
        summarize(records('here'), rows, measures),
        rows,
        measures
      ),
    };
  });

  const examples = Object.keys({ ...drawn.against, ...drawn.here }).length;
  const engineExamples = Object.entries(drawn.here).filter(
    ([key, each]) => each.engine === true && drawn.against[key]?.engine === true
  ).length;
  const problems = parityProblems(drawn.against, drawn.here, LABELS);
  if (examples > 0 && problems.length === 0 && engineExamples === 0) {
    problems.push('no example was drawn by an engine on both sides');
  }

  const sideOf = (side) => ({
    checkout: roots[side],
    configs: configs[side],
    packs: Object.values(results[side])[0][0].packs,
    environment: environments[side],
  });
  const typed = (name) =>
    options(args, name)
      .map((each) => `\`${each}\``)
      .join(', ');
  const result = {
    schemaVersion: 1,
    compare: { against: sideOf('against'), here: sideOf('here') },
    suites: sections,
    parity: { examples, engineExamples, drawn, problems },
  };
  const write = option(args, '--write', undefined);
  if (write !== undefined) {
    writeFileSync(fromStart(write), `${JSON.stringify(result, null, 2)}\n`);
  }
  if (args.includes('--json')) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(
      [
        ...(withConfigs
          ? [
              `# ${typed('--config')} against ${typed('--against-config')}`,
              '',
              // The commit is this checkout's; a config elsewhere has its own, which nothing here reads.
              `Against: ${packsOf(result.compare.against.packs)}. Here: ${packsOf(result.compare.here.packs)}. This checkout measured both, at ${commitOf(environments.here)}.`,
            ]
          : [
              `# This checkout against \`${against}\``,
              '',
              `Against: ${commitOf(environments.against)}. Here: ${commitOf(environments.here)}.`,
            ]),
        '',
        `Change is from Against to Here. Runs alternate between the two, each first in turn. ${describeEnvironmentLine({ ...environments.here, commit: null })}.`,
        '',
        ...sections.flatMap(
          ({
            title,
            runsPerScenario,
            scenarios: rows,
            measures,
            comparison,
            onlyAgainst,
            onlyHere,
          }) => [
            `## ${title}`,
            '',
            `Median of ${runsPerScenario} run${runsPerScenario === 1 ? '' : 's'} per scenario and side.`,
            '',
            comparisonToMarkdown({
              measures,
              scenarios: rows,
              comparison,
              labels: LABELS,
            }),
            '',
            ...[
              ['Against', onlyAgainst],
              ['Here', onlyHere],
            ].flatMap(([label, only]) =>
              only.length === 0
                ? []
                : [
                    `Only ${label} has ${only.map((each) => `\`${each}\``).join(', ')}, so nothing compares ${only.length === 1 ? 'it' : 'them'}.`,
                    '',
                  ]
            ),
          ]
        ),
        '## Drawing parity',
        '',
        examples === 0
          ? "Neither side's configs name a chart engine, so nothing was drawn."
          : problems.length === 0
            ? `All ${examples} examples drew the same markup and PNG on both sides, ${engineExamples} of them through an engine.`
            : [
                `${problems.length} problem${problems.length === 1 ? '' : 's'} over ${examples} examples:`,
                '',
                ...problems.map((problem) => `- ${problem}`),
              ].join('\n'),
        '',
      ].join('\n')
    );
  }
  if (problems.length > 0) {
    process.stderr.write(
      `The two sides don't draw the same: ${problems.length} problem${problems.length === 1 ? '' : 's'}.\n`
    );
    process.exitCode = 1;
  }
};

module.exports = { compare };
