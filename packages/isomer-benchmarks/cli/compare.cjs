/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// `bench compare`: runs suites against the installed build of one package and
// another build of it, swapping them in place between runs and alternating
// which goes first, then reports each side's medians and the change. With a
// chart engine among the configs, it also checks that the engine draws every
// charts-pack example the same with either build.

const { spawn } = require('node:child_process');
const {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} = require('node:fs');
const { cp } = require('node:fs/promises');
const { isBuiltin } = require('node:module');
const { pathToFileURL } = require('node:url');
const { constants, tmpdir } = require('node:os');
const {
  basename,
  dirname,
  join,
  isAbsolute,
  relative,
  resolve,
  sep,
} = require('node:path');

const ASIDE = '.isomer-bench-installed';
const SWAPPED = '.isomer-bench-swapped';
const LOCK = '.isomer-bench-lock';
const ABORTED = 'ISOMER_BENCH_INTERRUPTED';
/** Suites whose resolution happens in esbuild, which `alias.cjs` can't reach. */
const BUNDLED = new Set(['size']);

const lockedMessage = (dir) =>
  `${dir} is locked by another compare. Only after confirming its process has ended: ${[...recoverySteps(dir), `remove ${dir}${LOCK}`].join(', then ')}.`;

const checkLock = (dir) => {
  if (existsSync(`${dir}${LOCK}`)) {
    throw new Error(lockedMessage(dir));
  }
};

/** The directory of package `name` as Node resolves it from `from`, or `null`. */
const packageDir = (from, name) => {
  for (let dir = from; ; dir = dirname(dir)) {
    let candidate = join(dir, 'node_modules', name);
    const links = new Set();
    while (lstatSync(candidate, { throwIfNoEntry: false })?.isSymbolicLink()) {
      if (links.has(candidate)) {
        throw new Error(`cyclic package symlink at ${candidate}`);
      }
      links.add(candidate);
      candidate = resolve(dirname(candidate), readlinkSync(candidate));
    }
    checkLock(candidate);
    const recovery = leftover(candidate);
    if (recovery !== undefined) {
      throw new Error(recovery);
    }
    if (existsSync(join(candidate, 'package.json'))) {
      return realpathSync(candidate);
    }
    if (dirname(dir) === dir) {
      return null;
    }
  }
};

const manifest = (dir) =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));

/** A specifier's package name: `@scope/name/sub` is `@scope/name`. */
const packageName = (specifier) =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');

/**
 * Every installed copy of `name` reachable from each root's dependencies,
 * transitively, so a copy only another package resolves is found too.
 */
const installedCopies = (roots, name) => {
  const found = new Set();
  const seen = new Map();
  const queue = [];
  const visit = (dir, external, traverse = true) => {
    const policy = `${traverse}:${[...external].sort().join('\0')}`;
    if (dir === null || seen.get(dir)?.has(policy)) {
      return;
    }
    const policies = seen.get(dir) ?? new Set();
    policies.add(policy);
    seen.set(dir, policies);
    let own;
    try {
      own = manifest(dir);
    } catch {
      return;
    }
    if (external.has(own.name)) {
      return;
    }
    if (own.name === name) {
      found.add(dir);
    }
    if (traverse) {
      queue.push({ dir, own, external });
    }
  };
  for (const { dir, names, traverse, external: excluded = [] } of roots) {
    const external = new Set(excluded);
    visit(dir, external, traverse);
    for (const each of names) {
      if (!external.has(each)) {
        visit(packageDir(dir, each), external);
      }
    }
  }
  while (queue.length > 0) {
    const {
      dir,
      external,
      own: {
        dependencies = {},
        optionalDependencies = {},
        peerDependencies = {},
      },
    } = queue.shift();
    for (const each of Object.keys({
      ...dependencies,
      ...optionalDependencies,
      ...peerDependencies,
    })) {
      if (!external.has(each)) {
        visit(packageDir(dir, each), external);
      }
    }
  }
  return [...found];
};

const bundledEntries = (base, entry, { platform, kind, external }) =>
  kind === 'require-call'
    ? require('../lib/cjs/bundle_source.js').sourceEntryFiles({
        entry,
        resolveDir: base,
      })
    : require('./suites/size.cjs').resolvedInputs({
        base,
        entry,
        platform,
        external,
      });

/** Resolution roots of the selected workloads, including relative entry files. */
const workloadRoots = async (plans, engines, PACKAGE, REPO, target) => {
  const roots = [];
  const entry = async (base, specifier, bundle) => {
    if (
      isBuiltin(specifier) ||
      (bundle?.external ?? []).includes(packageName(specifier))
    ) {
      return;
    }
    const relativeEntry = specifier.startsWith('.') || isAbsolute(specifier);
    if (!relativeEntry) {
      packageDir(base, packageName(specifier));
    }
    const files =
      bundle === undefined
        ? [require.resolve(specifier, { paths: [base] })]
        : await bundledEntries(base, specifier, bundle);
    for (const file of files) {
      const dir = dirname(file);
      roots.push({
        dir,
        names: relativeEntry && bundle === undefined ? [target] : [],
        file,
        request: bundle === undefined ? specifier : file,
        base,
        traverse: bundle?.kind !== 'import-statement',
        external: bundle?.external,
      });
      for (let owner = dir; ; owner = dirname(owner)) {
        if (
          existsSync(join(owner, 'package.json')) &&
          typeof manifest(owner).name === 'string'
        ) {
          const {
            dependencies = {},
            optionalDependencies = {},
            peerDependencies = {},
          } = manifest(owner);
          roots.push({
            dir: owner,
            traverse: bundle?.kind !== 'import-statement',
            external: bundle?.external,
            names:
              bundle?.kind === 'import-statement'
                ? []
                : Object.keys({
                    ...dependencies,
                    ...optionalDependencies,
                    ...peerDependencies,
                  }),
          });
          break;
        }
        if (dirname(owner) === owner) {
          break;
        }
      }
    }
  };
  const raster = async (base) => {
    await entry(base, '@elastic/isomer-image-takumi');
    await entry(
      PACKAGE,
      '@fontsource/inter/files/inter-latin-400-normal.woff2'
    );
  };
  const charts = async (base, engine, png) => {
    for (const id of [
      '@elastic/isomer-sdk',
      '@elastic/isomer-runtime',
      '@elastic/isomer-primitives-charts',
    ]) {
      await entry(base, id);
    }
    if (engine) {
      await entry(base, engine);
    }
    if (png) {
      await raster(base);
    }
  };
  for (const { suiteName, picked } of plans) {
    if (
      (suiteName === 'size' && picked.length > 0) ||
      (suiteName === 'load' &&
        picked.some(({ spec }) =>
          spec.load.some((each) => typeof each === 'object')
        ))
    ) {
      await entry(PACKAGE, 'esbuild');
    }
    for (const { spec } of picked) {
      if (suiteName === 'load') {
        for (const each of spec.load) {
          await entry(
            spec.base,
            typeof each === 'string' ? each : each.source,
            typeof each === 'string'
              ? undefined
              : { platform: 'node', kind: 'require-call' }
          );
        }
      } else if (suiteName === 'size') {
        const external = require('./suites/size.cjs').externalsFor(
          spec.base,
          spec.entry
        );
        for (const platform of spec.nodeOnly ? ['node'] : ['node', 'browser']) {
          await entry(spec.base, spec.entry, {
            platform,
            kind: 'import-statement',
            external,
          });
        }
      } else if (suiteName === 'charts') {
        await charts(spec.base, spec.engine, spec.stage === 'png');
      } else if (suiteName === 'synthetic') {
        await entry(PACKAGE, '@elastic/isomer-runtime');
        await entry(PACKAGE, '@elastic/isomer-sdk');
      } else if (suiteName === 'takumi') {
        await entry(PACKAGE, '@elastic/isomer-image-takumi');
        for (const font of [
          '@fontsource/inter/files/inter-latin-400-normal.woff2',
          '@fontsource/roboto-mono/files/roboto-mono-latin-400-normal.woff2',
        ]) {
          await entry(PACKAGE, font);
        }
        const slides = join(REPO, 'packages/isomer-primitives-slides');
        for (const id of [
          '@elastic/isomer-runtime',
          '@elastic/isomer-primitives-slides',
        ]) {
          await entry(slides, id);
        }
      }
    }
  }
  for (const config of engines) {
    await charts(config.dir, resolve(config.dir, config.charts.engine), true);
  }
  return roots;
};

/** The other build as a directory, given or extracted from an npm tarball, and how to remove an extraction. */
const otherBuild = async (path, extract) => {
  if (statSync(path).isDirectory()) {
    return { dir: path, cleanup: () => {} };
  }
  const into = mkdtempSync(join(tmpdir(), 'isomer-bench-swap-'));
  const cleanup = () => rmSync(into, { recursive: true, force: true });
  try {
    await extract(path, into);
  } catch (error) {
    cleanup();
    throw error;
  }
  return { dir: join(into, 'package'), cleanup };
};

/** How to put back a copy a compare that didn't finish left swapped, or `undefined`. */
const recoverySteps = (dir) => {
  const aside = existsSync(`${dir}${ASIDE}`);
  const swapped = existsSync(`${dir}${SWAPPED}`);
  return [
    ...(aside && existsSync(dir)
      ? [`remove ${dir}, which holds the other build`]
      : []),
    ...(aside ? [`move ${dir}${ASIDE} back to ${dir}`] : []),
    ...(swapped ? [`remove ${dir}${SWAPPED}`] : []),
  ];
};

const leftover = (dir) => {
  const steps = recoverySteps(dir);
  return steps.length === 0
    ? undefined
    : `${dir} is left over from a compare that didn't finish: ${steps.join(', then ')}.`;
};

/**
 * Stages the other build beside each installed copy, without the source's
 * `node_modules`; a copy with its own `node_modules` keeps them, linked into
 * the staged build. Swapping renames, so the installed copy is never deleted:
 * it waits beside its place until `restore`.
 */
const swapper = async (installed, other, checkStopped = () => {}) => {
  const locked = [];
  const release = () => {
    for (const dir of locked) {
      rmSync(`${dir}${LOCK}`, { recursive: true, force: true });
    }
  };
  try {
    for (const dir of [...installed].sort()) {
      try {
        mkdirSync(`${dir}${LOCK}`);
      } catch (error) {
        if (error.code === 'EEXIST') {
          throw new Error(lockedMessage(dir));
        }
        throw error;
      }
      locked.push(dir);
    }
  } catch (error) {
    release();
    throw error;
  }
  const problems = installed.map(leftover).filter(Boolean);
  if (problems.length > 0) {
    release();
    throw new Error(problems.join('\n'));
  }
  try {
    for (const dir of installed) {
      const staged = `${dir}${SWAPPED}`;
      await cp(other, staged, {
        recursive: true,
        dereference: true,
        filter: (from) => {
          checkStopped();
          return !relative(other, from).split(sep).includes('node_modules');
        },
      });
      checkStopped();
      if (existsSync(join(dir, 'node_modules'))) {
        // Resolves only while the installed copy is aside, which is when this build is in place.
        symlinkSync(
          join('..', `${basename(dir)}${ASIDE}`, 'node_modules'),
          join(staged, 'node_modules'),
          'dir'
        );
      }
    }
  } catch (error) {
    // The preflight above means every staged copy is this run's.
    for (const dir of installed) {
      rmSync(`${dir}${SWAPPED}`, { recursive: true, force: true });
    }
    release();
    throw error;
  }
  let side = 'a';
  const use = (wanted) => {
    if (wanted === side) {
      return;
    }
    for (const dir of installed) {
      if (wanted === 'b') {
        renameSync(dir, `${dir}${ASIDE}`);
        renameSync(`${dir}${SWAPPED}`, dir);
      } else {
        renameSync(dir, `${dir}${SWAPPED}`);
        renameSync(`${dir}${ASIDE}`, dir);
      }
    }
    side = wanted;
  };
  // From what is on disk, so a swap that failed part way is undone too.
  const restore = () => {
    const failed = [];
    for (const dir of installed) {
      try {
        if (existsSync(`${dir}${ASIDE}`)) {
          rmSync(dir, { recursive: true, force: true });
          renameSync(`${dir}${ASIDE}`, dir);
        }
        rmSync(`${dir}${SWAPPED}`, { recursive: true, force: true });
      } catch (error) {
        failed.push(`${error.message}. ${leftover(dir) ?? ''}`.trim());
      }
    }
    side = 'a';
    if (failed.length === 0) {
      release();
    }
    if (failed.length > 0) {
      throw new Error(
        `compare couldn't put the installed build back:\n${failed.join('\n')}`
      );
    }
  };
  return { use, restore };
};

const checkDiscoveryLimit = (passes) => {
  if (passes >= 256) {
    throw new Error(
      'compare: discovery did not stabilize after 256 passes; the installed build is restored'
    );
  }
};

const discoveryBudget = (installed, state = {}) => {
  checkDiscoveryLimit(state.passes ?? 0);
  const passes = (state.passes ?? 0) + 1;
  const stagingHistory = new Set(state.stagingHistory ?? []);
  const key = JSON.stringify([...installed].sort());
  const revisits = (state.revisits ?? 0) + Number(stagingHistory.has(key));
  if (revisits >= 32) {
    throw new Error(
      'compare: discovery did not stabilize after 32 revisited staging sets; the installed build is restored'
    );
  }
  stagingHistory.add(key);
  return { stagingHistory: [...stagingHistory], revisits, passes };
};

const compare = async (args, deps, state = {}) => {
  checkDiscoveryLimit(state.passes ?? 0);
  const {
    DEFAULT_CONFIGS,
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
  } = deps;
  const {
    compareSummaries,
    comparisonToMarkdown,
    describeEnvironment,
    describeEnvironmentLine,
    parityProblems,
    parsePair,
    summarize,
  } = helpers();

  const suiteNames = (args[0] ?? '').split(',').filter(Boolean);
  if (suiteNames.length === 0 || args[0].startsWith('--')) {
    throw new Error('compare: name the suites to run, such as load,charts');
  }
  if (new Set(suiteNames).size !== suiteNames.length) {
    throw new Error('compare: name each suite only once');
  }
  const suites = suiteNames.map((name) => [name, suiteOf(name)]);
  if (args.includes('--check')) {
    throw new Error('compare takes no --check: it reports, it gates nothing');
  }
  const swaps = options(args, '--swap');
  if (swaps.length !== 1) {
    throw new Error('compare: give one --swap <package>=<directory or .tgz>');
  }
  const { name, value: path } = parsePair(swaps[0], '--swap');
  const aliases = Object.fromEntries(
    options(args, '--alias').map((raw) => {
      const pair = parsePair(raw, '--alias');
      return [pair.name, pair.value];
    })
  );
  const runs = runsOption(args, 5);
  const passed = options(args, '--config');
  const before = state.before ?? revision();
  const configs = loadConfigs(
    passed.length > 0 ? passed : DEFAULT_CONFIGS.map((each) => join(REPO, each))
  );
  const names = option(args, '--scenarios', undefined)?.split(',');

  let running;
  let stopped;
  let forceStop;
  const stop = (signal) => {
    stopped = signal;
    const child = running;
    child?.kill(signal);
    if (child !== undefined && forceStop === undefined) {
      forceStop = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      }, 1_000);
    }
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const extract = (path, into) =>
    new Promise((resolvePromise, reject) => {
      const interrupted = () =>
        Object.assign(
          new Error(`compare: stopped by ${stopped} during extraction`),
          { code: ABORTED }
        );
      if (stopped !== undefined) {
        reject(interrupted());
        return;
      }
      const child = spawn('tar', ['-xzf', path, '-C', into], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      running = child;
      const stderr = [];
      child.stderr.on('data', (chunk) => stderr.push(chunk));
      child.once('error', reject);
      child.once('close', (code, signal) => {
        running = undefined;
        clearTimeout(forceStop);
        forceStop = undefined;
        if (stopped !== undefined) {
          reject(interrupted());
        } else if (code === 0) {
          resolvePromise();
        } else {
          reject(
            new Error(
              `tar extraction failed: ${Buffer.concat(stderr).toString('utf8') || signal || code}`
            )
          );
        }
      });
    });
  let other;
  try {
    other = await otherBuild(fromStart(path), extract);
    const found = manifest(other.dir).name;
    if (found !== name) {
      throw new Error(`--swap ${name}=${path}: that build is ${found}`);
    }
    const aliased = Object.keys(aliases).length > 0;
    for (const [suiteName] of suites) {
      if (aliased && BUNDLED.has(suiteName)) {
        throw new Error(
          `compare: --alias reaches what Node resolves, not ${suiteName}'s esbuild bundles`
        );
      }
    }
    const sourced = configs.find(({ build }) => build === 'source');
    if (aliased && suiteNames.includes('load') && sourced !== undefined) {
      throw new Error(
        `compare: --alias reaches what Node resolves, not ${sourced.name}'s source bundle, which esbuild resolves`
      );
    }

    process.env.NODE_ENV = 'production';
    const plans = [];
    for (const [suiteName, suite] of suites) {
      if (!suite.usesConfigs && passed.length > 0) {
        throw new Error(
          `${suiteName} measures its own pack; it takes no --config`
        );
      }
      const planned = await suite.scenarios(suite.usesConfigs ? configs : []);
      plans.push({
        suiteName,
        suite,
        picked: pick(
          suiteName,
          planned,
          names?.filter((each) => planned.some((row) => row.name === each))
        ),
        runs: suite.deterministic ? 1 : runs,
      });
    }
    if (names !== undefined) {
      const known = new Set(
        plans.flatMap(({ picked }) => picked.map((each) => each.name))
      );
      const unknown = names.filter((each) => !known.has(each));
      if (unknown.length > 0) {
        throw new Error(
          `compare: no suite named has scenario ${unknown.join(', ')}`
        );
      }
    }

    const engines = configs.filter(
      ({ charts }) => charts?.engine !== undefined
    );
    const engineNames = new Set();
    for (const { name: engineName } of engines) {
      if (engineNames.has(engineName)) {
        throw new Error(`compare: duplicate engine config name ${engineName}`);
      }
      engineNames.add(engineName);
    }
    installedCopies(
      await workloadRoots(plans, engines, PACKAGE, REPO, name),
      name
    );
    const installed = [...new Set(state.discovered ?? [])];
    const versions = installed.map((dir) => manifest(dir).version);
    if (new Set(versions).size > 1) {
      throw new Error(
        `--swap ${name}: the suites load different versions of it, so one side would mix them; compare one config at a time:\n${installed
          .map((dir, at) => `${versions[at]} at ${dir}`)
          .join('\n')}`
      );
    }
    const [versionA] = versions;
    const versionB = manifest(other.dir).version;

    const aliasing = aliased
      ? {
          flags: ['--require', join(__dirname, 'alias.cjs')],
          env: { ISOMER_BENCH_ALIAS: JSON.stringify(aliases) },
        }
      : {};
    const labels = { a: 'Installed', b: 'Swapped' };

    const budget = discoveryBudget(installed, state);
    const usedCopies = new Set();
    const observedCopies = new Set(state.confirmed ?? []);
    const loadedRequests = new Set(state.requests ?? []);
    const failedRequests = new Set(state.failedRequests ?? []);
    const matchedRequests = new Set(state.matchedRequests ?? []);
    const history = new Set(state.history ?? []);
    const fingerprint = JSON.stringify([
      [...installed].sort(),
      [...observedCopies].sort(),
      [...matchedRequests].sort(),
      [...new Set(state.rejected ?? [])].sort(),
    ]);
    const repeated = history.has(fingerprint);
    const initialOwners = observedCopies.size;
    const initialMatches = matchedRequests.size;
    history.add(fingerprint);
    const stablePath = (file) => {
      file = realpathSync(file);
      for (const dir of [...installed].sort((a, b) => a.length - b.length)) {
        const prefix = `${dir}${ASIDE}`;
        if (file === prefix || file.startsWith(`${prefix}${sep}`)) {
          file = `${dir}${file.slice(prefix.length)}`;
        }
      }
      return file;
    };

    const stableIssuer = (file) => {
      try {
        return stablePath(file);
      } catch (error) {
        if (
          ['ENOENT', 'ENOTDIR'].includes(error.code) &&
          dirname(file) !== file
        ) {
          return join(stableIssuer(dirname(file)), basename(file));
        }
        throw error;
      }
    };

    const inspectCopies = (dirs, confirmed = true) => {
      const loaded = dirs.map(stablePath);
      if (confirmed) {
        for (const dir of loaded) {
          usedCopies.add(dir);
          observedCopies.add(dir);
        }
      }
      const unknown = [
        ...new Set(
          loaded.filter(
            (dir) =>
              !installed.includes(dir) &&
              (confirmed || !(state.rejected ?? []).includes(dir))
          )
        ),
      ];
      if (unknown.length === 0) {
        return;
      }
      const versions = unknown.map((dir) => manifest(dir).version);
      const mixed =
        installed.length === 0
          ? new Set(versions).size > 1
          : versions.some((version) => version !== versionA);
      throw Object.assign(
        new Error(
          `${mixed ? 'the suites load different versions of it' : 'unstaged package copies'} (${name}):\n${[...installed.map((dir) => `${versionA} at ${dir}`), ...unknown.map((dir) => `${manifest(dir).version} at ${dir}`)].join('\n')}`
        ),
        {
          code: mixed ? 'ISOMER_BENCH_MIXED' : 'ISOMER_BENCH_DISCOVERED',
          dirs: unknown,
        }
      );
    };
    const copiesFromTrace = (trace, hints = false, scopes, stderr = '') => {
      let scope = null;
      const found = new Set();
      const owners = new Map();
      const items = trace
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const failures = items.flatMap((item) =>
        Array.isArray(item?.failure)
          ? item.failure.filter((message) => typeof message === 'string')
          : []
      );
      let diagnostic = '';
      if (hints && scopes === undefined && failures.length === 0) {
        const normalize = (message) =>
          message
            .split('\n')
            .map((line) => line.trim())
            .join('\n');
        const patterns = new Map();
        const versions = new Map();
        for (const item of items) {
          if (
            typeof item?.hint !== 'string' ||
            typeof item.error !== 'string'
          ) {
            continue;
          }
          const key = normalize(item.error);
          const dir = dirname(item.hint);
          if (!versions.has(dir)) {
            try {
              versions.set(
                dir,
                versionA === undefined || manifest(dir).version === versionA
              );
            } catch {
              versions.set(dir, false);
            }
          }
          patterns.set(key, patterns.get(key) || versions.get(dir));
        }
        const { createDiagnosticMatcher } = require('./diagnostic_matcher.cjs');
        const match = createDiagnosticMatcher(
          [...patterns].map(([message, compatible]) => ({
            message,
            compatible,
          }))
        );
        const reports = [];
        let cursor = 0;
        for (const item of items) {
          if (item?.reported !== true || typeof item.output !== 'string') {
            continue;
          }
          const output = Buffer.from(item.output, 'base64').toString('utf8');
          if (output === '') {
            continue;
          }
          const start = stderr.indexOf(output, cursor);
          if (start < 0) {
            continue;
          }
          const end = start + output.length;
          let tied = false;
          let matches = false;
          for (const message of [output, ...(item.messages ?? [])]) {
            if (typeof message !== 'string') {
              continue;
            }
            const found = match(normalize(message));
            tied ||= found.found;
            matches ||= found.compatible;
            if (matches) {
              break;
            }
          }
          reports.push({
            ...item,
            level: /^\(node:\d+\) [A-Za-z]*Warning:/.test(output)
              ? 'warn'
              : item.level,
            text: output,
            start,
            end,
            tied,
            matches,
          });
          cursor = end;
        }
        const matchingError = reports.findLast(
          ({ level, matches }) => level === 'error' && matches
        );
        const error = reports.findLast(({ level }) => level === 'error');
        const laterWarnings = reports.filter(
          ({ level, start }) => level === 'warn' && start >= (error?.end ?? 0)
        );
        const warning =
          laterWarnings.findLast(({ matches }) => matches) ??
          laterWarnings.findLast(({ tied }) => tied);
        const reported = matchingError ?? warning ?? error;
        let position = reported?.end ?? 0;
        for (const report of reports) {
          const ignored =
            (report.level === 'warn' && report !== reported) ||
            (reported?.matches &&
              report.level === 'error' &&
              report.tied &&
              !report.matches);
          if (!ignored || report.start < position) {
            continue;
          }
          diagnostic += stderr.slice(position, report.start);
          position = report.end;
        }
        diagnostic += stderr.slice(position);
        if (diagnostic.trim() === '' && reported !== undefined) {
          failures.push(
            reported.text,
            ...(reported.messages ?? []).filter(
              (message) => typeof message === 'string'
            )
          );
        }
        if (failures.length === 0 && diagnostic !== '') {
          const lines = diagnostic.split('\n');
          const last = lines.findLastIndex((line) =>
            /^(?:[A-Za-z_$][\w$]*Error|Error|[A-Za-z_$][\w$]*Exception)(?: \[[^\]\r\n]*\])?:/.test(
              line
            )
          );
          if (last >= 0) {
            failures.push(lines.slice(last).join('\n'));
          }
        }
      }
      const normalized = failures.map((message) =>
        message
          .split('\n')
          .map((line) => line.trim())
          .join('\n')
      );
      for (const item of items) {
        if (
          hints &&
          scopes === undefined &&
          (typeof item?.error !== 'string' ||
            (!failures.some((message) => message.includes(item.error)) &&
              !normalized.some((message) =>
                message.includes(
                  item.error
                    .split('\n')
                    .map((line) => line.trim())
                    .join('\n')
                )
              ) &&
              !(
                failures.length === 0 &&
                diagnostic.trimEnd().endsWith(item.error.trimEnd())
              )))
        ) {
          continue;
        }
        if (
          typeof item === 'object' &&
          item !== null &&
          Object.hasOwn(item, 'scope')
        ) {
          scope = item.scope;
          continue;
        }
        if (
          hints &&
          scopes !== undefined &&
          (!scopes.has(scope) ||
            typeof item?.error !== 'string' ||
            !scopes.get(scope).includes(item.error))
        ) {
          continue;
        }
        if (item?.unsupported) {
          throw new Error(item.unsupported);
        }
        const file = hints
          ? item?.hint
          : typeof item === 'string'
            ? item
            : undefined;
        if (file === undefined) {
          continue;
        }
        let dir = dirname(file);
        const visited = [];
        while (!owners.has(dir)) {
          visited.push(dir);
          if (existsSync(join(dir, 'package.json'))) {
            const own = manifest(dir);
            if (typeof own.name === 'string') {
              owners.set(dir, own.name === name ? dir : null);
              break;
            }
          }
          if (dirname(dir) === dir || basename(dir) === 'node_modules') {
            owners.set(dir, null);
            break;
          }
          dir = dirname(dir);
        }
        const owner = owners.get(dir);
        for (const path of visited) {
          owners.set(path, owner);
        }
        if (owner !== null) {
          found.add(owner);
        }
      }
      return [...found];
    };

    /** A fresh Node process, its record read from `RECORD_FD`; a signal to this one stops it. */
    const spawnOn = (side, what, argv, flags = [], audit = false) =>
      new Promise((resolvePromise, reject) => {
        if (stopped !== undefined) {
          reject(new Error(`compare: stopped by ${stopped}`));
          return;
        }
        const { flags: aliasFlags = [], env } = side === 'b' ? aliasing : {};
        const child = spawn(
          process.execPath,
          [
            ...flags,
            ...(audit
              ? [
                  '--require',
                  join(__dirname, 'audit.cjs'),
                  '--experimental-loader',
                  pathToFileURL(join(__dirname, 'audit_loader.mjs')).href,
                ]
              : []),
            ...aliasFlags,
            ...argv,
          ],
          {
            cwd: PACKAGE,
            env: {
              ...process.env,
              ...env,
              ISOMER_BENCH_TARGET: name,
              ISOMER_BENCH_AUDIT: audit ? '1' : '',
              ISOMER_BENCH_AUDIT_PID: '',
            },
            stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
          }
        );
        running = child;
        const stderr = [];
        const record = [];
        const trace = [];
        child.stdio[4].on('data', (chunk) => trace.push(chunk));
        child.stdio[2].on('data', (chunk) => stderr.push(chunk));
        child.stdio[RECORD_FD].on('data', (chunk) => record.push(chunk));
        child.on('error', reject);
        child.on('close', (code, signal) => {
          running = undefined;
          clearTimeout(forceStop);
          forceStop = undefined;
          try {
            const traceText = Buffer.concat(trace).toString('utf8');
            const items = traceText
              .split('\n')
              .filter(Boolean)
              .map((line) => JSON.parse(line));
            const requestKey = (dir, request, issuer) =>
              JSON.stringify([
                stablePath(dir),
                request,
                typeof issuer === 'string' ? stableIssuer(issuer) : null,
              ]);
            for (const item of items) {
              if (typeof item?.loadedRequest === 'string') {
                for (const dir of copiesFromTrace(JSON.stringify(item.file))) {
                  const key = requestKey(dir, item.loadedRequest, item.issuer);
                  loadedRequests.add(key);
                  if (failedRequests.has(key)) {
                    matchedRequests.add(key);
                  }
                }
              }
            }
            if (side === 'b') {
              for (const item of items) {
                if (typeof item?.attempt?.request !== 'string') {
                  continue;
                }
                for (const dir of copiesFromTrace(JSON.stringify(item.hint))) {
                  const stable = stablePath(dir);
                  const key = requestKey(
                    stable,
                    item.attempt.request,
                    item.attempt.issuer
                  );
                  if (installed.includes(stable)) {
                    failedRequests.add(key);
                    if (loadedRequests.has(key)) {
                      matchedRequests.add(key);
                      usedCopies.add(stable);
                    }
                  }
                }
              }
            }
            inspectCopies(
              copiesFromTrace(Buffer.concat(trace).toString('utf8'))
            );
            if (code !== 0) {
              inspectCopies(
                copiesFromTrace(
                  Buffer.concat(trace).toString('utf8'),
                  true,
                  undefined,
                  Buffer.concat(stderr).toString('utf8')
                ),
                false
              );
            }
          } catch (error) {
            reject(error);
            return;
          }
          if (code === 0) {
            try {
              const parsed = JSON.parse(Buffer.concat(record).toString('utf8'));
              if (
                parsed === null ||
                typeof parsed !== 'object' ||
                (what.startsWith('preparing ')
                  ? !Array.isArray(parsed)
                  : Array.isArray(parsed))
              ) {
                throw new Error('expected a record');
              }
              if (
                !what.startsWith('preparing ') &&
                (typeof parsed.scenario !== 'string' ||
                  !Number.isFinite(parsed.peakRssMb))
              ) {
                throw new Error('expected scenario and peakRssMb');
              }
              const failedScopes = new Map(
                Object.entries(parsed.drawn ?? {})
                  .filter(([, drawing]) => drawing?.failed !== undefined)
                  .map(([key, drawing]) => [
                    key,
                    [drawing.failed, ...(drawing.causes ?? [])].join('\n'),
                  ])
              );
              if (failedScopes.size > 0) {
                inspectCopies(
                  copiesFromTrace(
                    Buffer.concat(trace).toString('utf8'),
                    true,
                    failedScopes
                  ),
                  false
                );
              }
              if (!Array.isArray(parsed)) {
                inspectCopies(JSON.parse(parsed.__isomerLoaded ?? '[]'));
                delete parsed.__isomerLoaded;
              }
              resolvePromise(parsed);
            } catch (error) {
              reject(
                Object.assign(
                  new Error(
                    `${what} returned an invalid record on side ${side} (${labels[side]}): ${error.message}\n${Buffer.concat(stderr).toString('utf8')}`
                  ),
                  { code: error.code, dirs: error.dirs }
                )
              );
            }
            return;
          }
          reject(
            new Error(
              `${what} failed on side ${side} (${labels[side]}):\n${
                Buffer.concat(stderr).toString('utf8') ||
                `exited with ${signal ?? code}`
              }`
            )
          );
        });
      });
    const run = (
      side,
      suiteName,
      { name: scenario, spec },
      audit = suiteName === 'parity'
    ) =>
      spawnOn(
        side,
        `${suiteName} ${scenario}`,
        [
          join(__dirname, 'run.cjs'),
          '--child',
          suiteName,
          scenario,
          JSON.stringify(spec),
        ],
        deps.NODE_FLAGS,
        audit
      );
    // In a fresh process per side, so neither side's preparation reads the other's build.
    const prepare = async (side, { suiteName, suite, picked }) => {
      if (suite.prepare === undefined) {
        return picked;
      }
      const file = join(corpusDir, '.scenario-plan.json');
      writeFileSync(file, JSON.stringify(picked));
      try {
        return await spawnOn(
          side,
          `preparing ${suiteName}`,
          [join(__dirname, 'prepare.cjs'), suiteName, file],
          [],
          true
        );
      } finally {
        rmSync(file, { force: true });
      }
    };

    const records = { a: {}, b: {} };
    const drawn = { a: {}, b: {} };
    let swap;
    let corpusDir;
    let discovered;
    let pruned;
    let rejected;
    try {
      swap = await swapper(installed, other.dir, () => {
        if (stopped !== undefined) {
          throw new Error(`compare: stopped by ${stopped}`);
        }
      });
      other.cleanup();
      const corpus = {};
      if (
        engines.length > 0 ||
        plans.some(({ suite }) => suite.prepare !== undefined)
      ) {
        corpusDir = mkdtempSync(join(tmpdir(), 'isomer-bench-corpus-'));
      }
      for (const config of engines) {
        const { corpus: examples } = await run('a', 'parity', {
          name: `${config.name}:corpus`,
          spec: { base: config.dir, collect: true },
        });
        corpus[config.name] = join(corpusDir, `${config.name}.json`);
        writeFileSync(corpus[config.name], JSON.stringify(examples));
      }
      for (const side of ['a', 'b']) {
        swap.use(side);
        for (const plan of plans) {
          for (const scenario of await prepare(side, plan)) {
            await run(side, plan.suiteName, scenario, true);
          }
        }
      }
      for (const side of ['a', 'b']) {
        swap.use(side);
        for (const config of engines) {
          const { drawn: each } = await run(side, 'parity', {
            name: `${config.name}:parity`,
            spec: {
              base: config.dir,
              corpusFile: corpus[config.name],
              engine: resolve(config.dir, config.charts.engine),
            },
          });
          const { drawn: coverage } = await run(side, 'parity', {
            name: `${config.name}:coverage`,
            spec: {
              base: config.dir,
              corpusFile: corpus[config.name],
              engine: resolve(config.dir, config.charts.engine),
              coverage: true,
            },
          });
          for (const [example, hashes] of Object.entries(each)) {
            const counted = coverage[example];
            drawn[side][`${config.name}:${example}`] =
              'failed' in hashes
                ? hashes
                : counted === undefined
                  ? { failed: 'coverage record missing' }
                  : 'failed' in counted
                    ? counted
                    : { ...hashes, ...counted };
          }
        }
      }
      if (installed.length === 0) {
        throw new Error(`--swap ${name}: not installed for any config`);
      }
      const unused = installed.filter((dir) => !usedCopies.has(dir));
      if (unused.length > 0) {
        if (usedCopies.size === 0) {
          throw new Error(
            `--swap ${name}: no selected workload loaded the discovered package copies`
          );
        }
        throw Object.assign(
          new Error('compare: removing unused advisory copies'),
          {
            code: 'ISOMER_BENCH_PRUNE',
            dirs: [...usedCopies],
            rejected: [...(state.rejected ?? []), ...unused],
          }
        );
      }
      const rounds = Math.max(...plans.map((plan) => plan.runs));
      for (let round = 0; round < rounds; round += 1) {
        // Alternate which side goes first, so drift over the run falls on both.
        for (const side of round % 2 === 0 ? ['a', 'b'] : ['b', 'a']) {
          swap.use(side);
          for (const plan of plans) {
            if (round >= plan.runs) {
              continue;
            }
            for (const scenario of await prepare(side, plan)) {
              (records[side][plan.suiteName] ??= []).push(
                await run(side, plan.suiteName, scenario)
              );
            }
          }
        }
      }
    } catch (error) {
      if (stopped === undefined) {
        if (error.code === 'ISOMER_BENCH_DISCOVERED') {
          discovered = error.dirs;
        } else if (error.code === 'ISOMER_BENCH_PRUNE') {
          pruned = error.dirs;
          rejected = error.rejected;
        } else {
          throw error;
        }
      }
    } finally {
      try {
        swap?.restore();
      } finally {
        if (corpusDir !== undefined) {
          rmSync(corpusDir, { recursive: true, force: true });
        }
      }
    }
    if (stopped !== undefined) {
      process.stderr.write(
        `compare: stopped by ${stopped}; the installed build is back.\n`
      );
      process.exitCode = 128 + constants.signals[stopped];
      return;
    }
    if (
      (pruned !== undefined || discovered !== undefined) &&
      repeated &&
      observedCopies.size === initialOwners &&
      matchedRequests.size === initialMatches
    ) {
      throw new Error(
        'compare: discovery repeated a staging state without progress; the installed build is restored'
      );
    }
    if (pruned !== undefined) {
      return compare(args, deps, {
        before,
        ...budget,
        discovered: pruned,
        rejected,
        confirmed: [...observedCopies],
        requests: [...loadedRequests],
        failedRequests: [...failedRequests],
        matchedRequests: [...matchedRequests],
        history: [...history],
      });
    }
    if (discovered !== undefined) {
      return compare(args, deps, {
        before,
        ...budget,
        discovered: [...(state.discovered ?? []), ...discovered],
        rejected: state.rejected,
        confirmed: [...observedCopies],
        requests: [...loadedRequests],
        failedRequests: [...failedRequests],
        matchedRequests: [...matchedRequests],
        history: [...history],
      });
    }
    if (installed.length === 0) {
      throw new Error(`--swap ${name}: not installed for any config`);
    }
    const after = revision();

    const aliasText = Object.entries(aliases)
      .map(([from, to]) => `\`${from}\` as \`${to}\``)
      .join(', ');
    const environment = describeEnvironment({
      commit: before.commit,
      ...(before.uncommitted === undefined
        ? {}
        : {
            uncommitted:
              before.uncommitted ||
              after.uncommitted === true ||
              before.commit !== after.commit,
          }),
      packages: { [name]: versionA },
      nodeFlags: deps.NODE_FLAGS,
    });
    const sections = plans.map(
      ({ suiteName, suite, picked: scenarios, runs: own }) => {
        const summaries = {
          a: summarize(records.a[suiteName] ?? [], scenarios, suite.measures),
          b: summarize(records.b[suiteName] ?? [], scenarios, suite.measures),
        };
        return {
          suite: suiteName,
          title: suite.title,
          runsPerScenario: own,
          scenarios: scenarios.map(({ name: each, about }) => ({
            name: each,
            about,
          })),
          measures: suite.measures,
          summaries,
          comparison: compareSummaries(
            summaries.a,
            summaries.b,
            scenarios,
            suite.measures
          ),
        };
      }
    );
    const problems = parityProblems(drawn.a, drawn.b, labels);
    const engineExamples = Object.entries(drawn.a).filter(
      ([key, each]) => each.engineCharts > 0 && drawn.b[key]?.engineCharts > 0
    ).length;
    const fallbackExamples = Object.entries(drawn.a).filter(
      ([key, each]) =>
        each.engineCharts === 0 && drawn.b[key]?.engineCharts === 0
    ).length;
    const mixedExamples = Object.entries(drawn.a).filter(
      ([key, each]) =>
        typeof each.engineCharts === 'number' &&
        typeof drawn.b[key]?.engineCharts === 'number' &&
        Boolean(each.engineCharts) !== Boolean(drawn.b[key].engineCharts)
    ).length;
    const result = {
      schemaVersion: 1,
      compare: {
        package: name,
        installed: { version: versionA, dirs: installed },
        swapped: { version: versionB, from: fromStart(path), aliases },
      },
      environment,
      suites: sections.map((section) => ({
        ...section,
        runs: {
          a: records.a[section.suite] ?? [],
          b: records.b[section.suite] ?? [],
        },
      })),
      parity: {
        examples: Object.keys(drawn.a).length,
        engineExamples,
        fallbackExamples,
        mixedExamples,
        drawn,
        problems,
      },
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
          `# ${name}: installed against swapped`,
          '',
          `Installed: ${name} ${versionA}. Swapped: ${basename(path)} (${name} ${versionB})${
            aliasText === ''
              ? ''
              : `, resolving CommonJS requires of ${aliasText}`
          }. Runs alternate between the two, each side first in turn. ${describeEnvironmentLine(environment)}.`,
          '',
          ...sections.flatMap(
            ({ title, runsPerScenario, scenarios, measures, comparison }) => [
              `## ${title}`,
              '',
              `Median of ${runsPerScenario} run${runsPerScenario === 1 ? '' : 's'} per scenario and side.`,
              '',
              comparisonToMarkdown({
                measures,
                scenarios,
                comparison,
                labels,
              }),
              '',
            ]
          ),
          '## Drawing parity',
          '',
          engines.length === 0
            ? 'No config names a chart engine, so nothing was drawn.'
            : problems.length === 0
              ? `All ${Object.keys(drawn.a).length} examples drew the same markup and PNG: ${engineExamples} engine-drawn examples on both builds; ${fallbackExamples} without engine content on either build; ${mixedExamples} with different engine coverage.`
              : [
                  `${problems.length} of ${Object.keys({ ...drawn.a, ...drawn.b }).length} examples differ:`,
                  '',
                  ...problems.map((problem) => `- ${problem}`),
                ].join('\n'),
          '',
        ].join('\n')
      );
    }
    if (problems.length > 0) {
      process.stderr.write(
        `${problems.length} examples drew differently with ${basename(path)}.\n`
      );
      process.exitCode = 1;
    }
  } catch (error) {
    if (stopped === undefined || error.code !== ABORTED) {
      throw error;
    }
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 128 + constants.signals[stopped];
  } finally {
    try {
      other?.cleanup();
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      clearTimeout(forceStop);
    }
  }
};

module.exports = {
  compare,
  discoveryBudget,
  installedCopies,
  swapper,
  workloadRoots,
};
