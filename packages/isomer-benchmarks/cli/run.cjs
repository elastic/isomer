/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Runs a suite, one fresh Node process per scenario run, as a host loads the
// built CommonJS packages; or writes the docs' results page from the
// committed baselines.
//
//   node cli/run.cjs <suite> [--config <file>]... [--runs 5] [--scenarios a,b] [--write <file>] [--json]
//   node cli/run.cjs <suite> --check [--config <file>]... [--runs 3]
//   node cli/run.cjs compare <suite>[,<suite>] --swap <package>=<dir or .tgz> [--alias <from>=<to>]... [--config <file>]... [--runs 5] [--scenarios a,b] [--write <file>] [--json]
//   node cli/run.cjs report [--check]
//   node cli/run.cjs smoke
//
// Paths are relative to where the command was started, even through
// `pnpm --filter`. Run `pnpm build` first.

const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { basename, dirname, join, relative, resolve } = require('node:path');

const PACKAGE = resolve(__dirname, '..');
const REPO = resolve(PACKAGE, '../..');
const SUITES = ['load', 'synthetic', 'size', 'charts', 'takumi'];
const NODE_FLAGS = ['--disallow-code-generation-from-strings', '--expose-gc'];
/** What a child writes its one JSON record to, apart from anything a package logs. */
const RECORD_FD = 3;
const RESULTS_PAGE = join(PACKAGE, 'docs/results.md');
/** The in-repo configs a suite measures when no `--config` is passed. */
const DEFAULT_CONFIGS = [
  'packages/isomer-primitives-slides/isomer-bench.config.cjs',
  'packages/isomer-primitives-charts/isomer-bench.config.cjs',
  'packages/isomer-charts-elastic/isomer-bench.config.cjs',
];

/** The versions the numbers depend on, resolved as the suites resolve them. */
const VERSIONED = [
  '@elastic/isomer-sdk',
  '@elastic/isomer-runtime',
  '@elastic/isomer-agent-tools',
  '@elastic/isomer-image-takumi',
  '@elastic/isomer-primitives-charts',
  '@elastic/isomer-charts-elastic',
  '@elastic/isomer-primitives-slides',
  'react',
  'react-dom',
  'zod',
];
/** What a suite loads from a pack's own directory rather than this package's. */
const FROM_PACK = [
  '@elastic/isomer-sdk',
  '@elastic/isomer-runtime',
  '@elastic/isomer-primitives-charts',
  '@elastic/isomer-image-takumi',
];

/**
 * Where the command was started, so relative paths mean what the user typed:
 * through `pnpm --filter` into this package that is `INIT_CWD`, and from
 * another package's script, that package.
 */
const startedIn =
  process.cwd() === PACKAGE
    ? (process.env.INIT_CWD ?? process.cwd())
    : process.cwd();
const fromStart = (path) => resolve(startedIn, path);

const helpers = () => require(join(PACKAGE, 'lib/cjs/index.js'));
const suiteOf = (name) => {
  if (!SUITES.includes(name)) {
    throw new Error(`${name}: unknown suite; one of ${SUITES.join(', ')}`);
  }
  return require(`./suites/${name}.cjs`);
};

/** A package's version as resolved from `base`, or `null` when it isn't installed there. */
const versionFrom = (base, name) => {
  let dir;
  try {
    dir = dirname(require.resolve(name, { paths: [base] }));
  } catch {
    return null;
  }
  // An `exports` map may hide `package.json`; walk up from the entry instead.
  for (;;) {
    try {
      const { name: found, version } = JSON.parse(
        readFileSync(join(dir, 'package.json'), 'utf8')
      );
      if (found === name) {
        return version;
      }
    } catch {
      // No manifest here; keep walking.
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
};

// Its own file, so recording the checkout loads nothing the suites measure.
const revision = () =>
  require(join(PACKAGE, 'lib/cjs/revision.js')).revision(REPO);

// The child gets only the scenario's spec, never a config, so nothing a
// config imports is loaded where the suite measures.
const child = async (suiteName, scenario, spec) => {
  const record = await (
    suiteName === 'parity' ? require('./parity.cjs') : suiteOf(suiteName)
  ).run(JSON.parse(spec));
  // `maxRSS` is in kilobytes.
  const peakRssMb = process.resourceUsage().maxRSS / 1024;
  // Package-copy auditing runs after all measurements.
  const target = process.env.ISOMER_BENCH_TARGET;
  const owners = new Map();
  const loaded = new Set();
  if (target !== undefined) {
    for (const file of Object.keys(require.cache)) {
      let dir = dirname(file);
      const visited = [];
      while (!owners.has(dir)) {
        visited.push(dir);
        const path = join(dir, 'package.json');
        if (existsSync(path)) {
          const { name } = JSON.parse(readFileSync(path, 'utf8'));
          if (typeof name === 'string') {
            owners.set(dir, name === target ? dir : null);
            break;
          }
        }
        const parent = dirname(dir);
        if (parent === dir || basename(dir) === 'node_modules') {
          owners.set(dir, null);
          break;
        }
        dir = parent;
      }
      const owner = owners.get(dir);
      for (const path of visited) {
        owners.set(path, owner);
      }
      if (owner !== null) {
        loaded.add(owner);
      }
    }
  }
  require('node:fs').writeSync(
    RECORD_FD,
    JSON.stringify({
      scenario,
      peakRssMb,
      ...record,
      ...(target === undefined
        ? {}
        : { __isomerLoaded: JSON.stringify([...loaded]) }),
    })
  );
};

const option = (args, name, fallback) => {
  const at = args.indexOf(name);
  return at === -1 ? fallback : args[at + 1];
};

const options = (args, name) =>
  args.flatMap((arg, at) => (arg === name ? [args[at + 1]] : []));

const RUNS = 5;
/** Fewer than a report's, so a gate stays quick; a median of 3 still drops one outlier. */
const CHECK_RUNS = 3;

const runsOption = (args, fallback) => {
  const raw = option(args, '--runs', String(fallback));
  const runs = Number(raw);
  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error(`--runs ${raw}: a whole number of runs, at least 1`);
  }
  return runs;
};

/**
 * Set before anything loads React, and inherited by children, so every build
 * loaded is the production one a production host loads; the environment
 * records it from here.
 */
const setProduction = () => {
  process.env.NODE_ENV = 'production';
};

const loadConfigs = (paths) =>
  paths.map((path) => {
    const file = fromStart(path);
    const config = require(file);
    // A config may set it, say by loading an env file; the next config, children and the result stay production.
    setProduction();
    const problem = helpers().benchConfigProblem(config);
    if (problem !== undefined) {
      throw new Error(`${path}: ${problem}`);
    }
    const unknown = Object.keys(config.bounds ?? {}).find(
      (suite) => !SUITES.includes(suite)
    );
    if (unknown !== undefined) {
      throw new Error(
        `${path}: \`bounds\` names ${unknown}, not a suite; one of ${SUITES.join(', ')}`
      );
    }
    return { ...config, dir: dirname(file) };
  });

const pick = (suiteName, planned, names) => {
  const seen = new Set();
  for (const { name } of planned) {
    if (seen.has(name)) {
      throw new Error(
        `${suiteName}: two scenarios are named ${name}; give each config its own name and entries`
      );
    }
    seen.add(name);
  }
  return names === undefined
    ? planned
    : names.map((name) => {
        const scenario = planned.find((each) => each.name === name);
        if (scenario === undefined) {
          throw new Error(`${suiteName}: unknown scenario ${name}`);
        }
        return scenario;
      });
};

const spawnChild = (suiteName, { name, spec }) => {
  const run = spawnSync(
    process.execPath,
    [
      ...NODE_FLAGS,
      __filename,
      '--child',
      suiteName,
      name,
      JSON.stringify(spec),
    ],
    {
      cwd: PACKAGE,
      stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
      maxBuffer: 1 << 24,
    }
  );
  if (run.status !== 0) {
    throw new Error(`${suiteName} ${name} run failed:\n${run.output[2]}`);
  }
  return JSON.parse(run.output[RECORD_FD].toString('utf8'));
};

/** Plans, picks and prepares a suite's scenarios, then runs each `runs` times. */
const measure = async (suiteName, { runs, configs, names }) => {
  const suite = suiteOf(suiteName);
  const picked = pick(suiteName, await suite.scenarios(configs), names);
  const scenarios = (await suite.prepare?.(picked)) ?? picked;
  const records = scenarios.flatMap((scenario) =>
    Array.from({ length: runs }, () => spawnChild(suiteName, scenario))
  );
  return { suite, scenarios, records };
};

const runSuite = async (suiteName, args) => {
  const suite = suiteOf(suiteName);
  const check = args.includes('--check');
  const runs = suite.deterministic
    ? 1
    : runsOption(args, check ? CHECK_RUNS : RUNS);
  const passed = options(args, '--config');
  const writeTo = option(args, '--write', undefined);
  if (
    check &&
    writeTo !== undefined &&
    !relative(join(PACKAGE, 'baselines'), fromStart(writeTo)).startsWith('..')
  ) {
    throw new Error(
      '--check runs only the bounded scenarios, so it writes no baseline: a baseline needs every row'
    );
  }
  if (check && args.includes('--scenarios')) {
    throw new Error(
      '--check runs the bounded scenarios; it takes no --scenarios'
    );
  }
  if (passed.length > 0 && !suite.usesConfigs) {
    throw new Error(`${suiteName} measures its own pack; it takes no --config`);
  }
  const before = revision();
  const configs = suite.usesConfigs
    ? loadConfigs(
        passed.length > 0
          ? passed
          : DEFAULT_CONFIGS.map((path) => join(REPO, path))
      )
    : [];
  const bounds = check ? boundsFor(suiteName, configs, passed.length > 0) : {};
  if (check && suite.mustBound !== undefined) {
    // With `--config`, only those packs' rows: the SDK's own are held from `bounds/`.
    const missing = helpers().unbounded(
      Object.fromEntries(
        (await suite.scenarios(configs))
          .filter(({ core }) => !(passed.length > 0 && core))
          .map((scenario) => [scenario.name, suite.mustBound(scenario)])
      ),
      bounds
    );
    if (missing.length > 0) {
      throw new Error(
        `${suiteName}: no bound for ${missing.join(', ')}; add each to bounds/${suiteName}.json or its pack's config`
      );
    }
  }
  const { scenarios, records } = await measure(suiteName, {
    runs,
    configs,
    names: check
      ? Object.keys(bounds)
      : option(args, '--scenarios', undefined)?.split(','),
  });

  // A checkout that changed during the run can't reproduce it either.
  const after = revision();
  const checkout = {
    commit: before.commit,
    ...(before.uncommitted === undefined
      ? {}
      : {
          uncommitted:
            before.uncommitted ||
            after.uncommitted === true ||
            before.commit !== after.commit,
        }),
  };
  const { describeEnvironment, summarize } = helpers();
  const result = {
    schemaVersion: 1,
    suite: suiteName,
    about: suite.about,
    environment: describeEnvironment({
      ...checkout,
      packages: Object.fromEntries([
        ...VERSIONED.map((name) => [name, versionFrom(PACKAGE, name)]),
        // takumi's own dependencies resolve only from its package.
        ...(suiteName === 'takumi'
          ? ['@takumi-rs/core', 'takumi-pdf'].map((name) => [
              name,
              versionFrom(join(PACKAGE, '../isomer-image-takumi'), name),
            ])
          : []),
      ]),
      nodeFlags: NODE_FLAGS,
    }),
    // The versions each pack's rows load, of those it installs.
    packs: configs.map(({ name, build = 'built', dir }) => ({
      name,
      build,
      packages: Object.fromEntries(
        FROM_PACK.flatMap((each) => {
          const version = versionFrom(dir, each);
          return version === null ? [] : [[each, version]];
        })
      ),
    })),
    runsPerScenario: runs,
    measures: suite.measures,
    scenarios: scenarios.map(({ name, about }) => ({ name, about })),
    runs: records,
    summary: summarize(records, scenarios, suite.measures),
  };

  const write = option(args, '--write', undefined);
  if (write !== undefined) {
    writeFileSync(fromStart(write), `${JSON.stringify(result, null, 2)}\n`);
  }
  if (check) {
    holdToBounds(result, bounds);
    return;
  }
  process.stdout.write(
    args.includes('--json')
      ? `${JSON.stringify(result, null, 2)}\n`
      : `${suiteSection(result)}\n`
  );
};

/**
 * What `--check` holds a suite to: each config's own bounds, and with no
 * `--config`, also this package's `bounds/<suite>.json`.
 */
const boundsFor = (suiteName, configs, passedConfigs) => {
  const file = join(PACKAGE, 'bounds', `${suiteName}.json`);
  const own =
    !passedConfigs && existsSync(file)
      ? [JSON.parse(readFileSync(file, 'utf8'))]
      : [];
  // A config's bounds were held to the same rule when it loaded.
  const problem = own.map(helpers().boundsProblem).find(Boolean);
  if (problem !== undefined) {
    throw new Error(`bounds/${suiteName}.json: ${problem}`);
  }
  const bounds = Object.create(null);
  for (const each of [
    ...own,
    ...configs.map(({ bounds: mine }) => mine?.[suiteName] ?? {}),
  ]) {
    for (const [scenario, measures] of Object.entries(each)) {
      for (const [key, bound] of Object.entries(measures)) {
        if (bounds[scenario]?.[key] !== undefined) {
          throw new Error(`${scenario} ${key}: bounded twice`);
        }
        bounds[scenario] = { ...bounds[scenario], [key]: bound };
      }
    }
  }
  if (Object.keys(bounds).length === 0) {
    throw new Error(
      `${suiteName}: nothing to check; no bounds name this suite`
    );
  }
  return bounds;
};

const holdToBounds = ({ summary }, bounds) => {
  const checks = helpers().checkBounds(summary, bounds);
  for (const { scenario, key, median, bound, ok } of checks) {
    process.stdout.write(
      `${ok ? '✓' : '✗'} ${scenario} ${key}: ${median.toFixed(1)}, bound ${bound}\n`
    );
  }
  const over = checks.filter(({ ok }) => !ok).length;
  if (over > 0) {
    process.stderr.write(`${over} of ${checks.length} over their bound.\n`);
    process.exitCode = 1;
  }
};

/** One run of each suite's first and last scenario: does every suite still run? */
const smoke = async () => {
  for (const suiteName of SUITES) {
    const suite = suiteOf(suiteName);
    const configs = suite.usesConfigs
      ? loadConfigs(DEFAULT_CONFIGS.map((path) => join(REPO, path)))
      : [];
    const planned = await suite.scenarios(configs);
    const names = [...new Set([planned[0].name, planned.at(-1).name])];
    const { records } = await measure(suiteName, { runs: 1, configs, names });
    for (const { scenario } of records) {
      process.stdout.write(`✓ ${suiteName} ${scenario}\n`);
    }
  }
};

const suiteSection = (result) => {
  const { describeEnvironmentLine, summarize, toMarkdown } = helpers();
  const { suite, environment, runsPerScenario, scenarios } = result;
  // From the suite's code and the raw runs, so neither a saved description nor a saved summary drifts.
  const { about, measures: labels } = suiteOf(suite);
  const measures = result.measures.map(
    (measure) => labels.find(({ key }) => key === measure.key) ?? measure
  );
  const summary = summarize(result.runs, scenarios, measures);
  const notes = suiteOf(suite).notes?.({ ...result, summary }) ?? [];
  return [
    `## ${suiteOf(suite).title}`,
    '',
    about,
    '',
    `${
      suiteOf(suite).deterministic
        ? 'Measured once'
        : `Median of ${runsPerScenario} runs per scenario`
    }. ${describeEnvironmentLine(environment)}.`,
    '',
    toMarkdown({ measures, scenarios, summary }),
    '',
    // A scenario its name describes has no `about`.
    ...scenarios
      .filter(({ about: what }) => what !== '')
      .map(({ name, about: what }) => `- \`${name}\`: ${what}`),
    ...notes.flatMap((note) => ['', note]),
  ].join('\n');
};

const resultsPage = async () => {
  const sections = SUITES.map((suite) =>
    suiteSection(
      JSON.parse(
        readFileSync(join(PACKAGE, 'baselines', `${suite}.json`), 'utf8')
      )
    )
  );
  const page = [
    '---',
    'navigation_title: Raw results',
    'description: What each Isomer package costs to load and run, from the committed benchmark baselines.',
    '---',
    '',
    '<!-- Generated by `pnpm --filter @elastic/isomer-benchmarks bench report` from `baselines/*.json`; do not edit. -->',
    '',
    '# Raw benchmark results',
    '',
    'The raw tables, each generated from a committed baseline. For what they add up to, start with the [TL;DR](index.md); [Measuring Isomer](index.md#what-each-suite-claims) says what each measure claims, and [Sizing a host](sizing.md) turns the numbers into guidance.',
    '',
    ...sections.flatMap((section) => [section, '']),
  ].join('\n');
  const prettier = require(require.resolve('prettier', { paths: [REPO] }));
  return prettier.format(page, { parser: 'markdown' });
};

const report = async (args) => {
  const page = await resultsPage();
  if (args.includes('--check')) {
    if (readFileSync(RESULTS_PAGE, 'utf8') !== page) {
      process.stderr.write(
        'docs/results.md differs from baselines/; run `pnpm --filter @elastic/isomer-benchmarks bench report`, then `pnpm docs:assemble`.\n'
      );
      process.exitCode = 1;
    }
    return;
  }
  writeFileSync(RESULTS_PAGE, page);
};

const main = async () => {
  const args = process.argv.slice(2);
  setProduction();
  if (args[0] === '--child') {
    await child(args[1], args[2], args[3]);
  } else if (args[0] === 'report') {
    await report(args.slice(1));
  } else if (args[0] === 'smoke') {
    await smoke();
  } else if (args[0] === 'compare') {
    await require('./compare.cjs').compare(args.slice(1), {
      DEFAULT_CONFIGS,
      NODE_FLAGS,
      PACKAGE,
      RECORD_FD,
      REPO,
      fromStart,
      helpers,
      loadConfigs,
      option,
      options,
      pick,
      revision,
      runsOption,
      suiteOf,
    });
  } else if (args[0] === undefined) {
    throw new Error(
      `Name a suite (${SUITES.join(', ')}), \`compare\`, \`report\` or \`smoke\`.`
    );
  } else {
    await runSuite(args[0], args.slice(1));
  }
};

main().catch((error) => {
  if (process.env.ISOMER_BENCH_AUDIT === '1') {
    require('./audit_shared.cjs').recordFailure(error);
  }
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
