---
navigation_title: Benchmarks
description: Measures what each Isomer package costs to load, run and ship, apart from any host.
---

# Measuring Isomer

`@elastic/isomer-benchmarks` measures what Isomer itself costs, apart from any host. Measuring inside a host shows the cost of the whole stack, with Isomer's share mixed in. These benchmarks load the built packages through their public entries, as a Node host does, and attribute each cost to the package and step that owns it.

## TL;DR

- **Isomer's per-request work is cheap.** A 100-node composition validates in about 0.2 ms, and validating and rendering it as HTML or a snapshot takes about 0.2 to 0.25 ms end to end. Each further node adds about 1.2 µs, almost all of it validation.
- **Loading code at startup is where the cost is.** The SDK and the runtime with takumi hold about 72 MB RSS before any request, against 42 MB for Node alone. A pack adds its own: about 78 MB with the charts pack and 95 MB with the slides pack.
- **The heaviest single entry is the Elastic Charts engine,** at about 730 CommonJS modules, because it loads `@elastic/charts`. With the SDK and the runtime it reaches about 118 MB. A host that only validates or resolves charts doesn't need it.
- **Bundled, the SDK root is about 185 KB minified, but only about 40 KB is its own code.** The rest is the Markdown parser, which `./react` and `./slack` pull in too. The runtime is about 340 KB, since it also bundles `acorn`, about 120 KB, to check embedded scripts.
- **Subpaths help:** `@elastic/isomer-sdk/text` loads 3 modules against about 150 for the SDK root, and the charts pack's `/scene` and `/resolve` load under 50 against about 320 for its root.
- **Pay one-time costs at startup:** assemble the runtime once (about 1.5 ms for 10 primitive types, 5.5 ms for 200) and validate one composition, since the first costs about ten times the rest.
- **Drawing charts outweighs all of that.** With the Elastic Charts engine loaded, a process holds about 131 MB before its first chart. One xy line at the charts pack's whole input budget takes about 0.65 s to validate and render as a snapshot, under 0.1 s to rasterize, and peaks at about 360 MB. A host bounds that with `inputBudget` and a limiter: 16 small charts at once peak about 75 MB lower through a limiter of 2, and finish about 45 ms later.
- **takumi itself is light; its PDF worker isn't.** Loading takumi and registering the slides theme's 10 font faces holds about 58 MB RSS, and a 1920×1080 slide takes about 6 ms to PNG. A cold one-page PDF, which starts the PDF worker, takes about 130 ms including benchmark setup and raises peak RSS by about 75 MB. On macOS, the repeated PNG run ended about 9 MB above its first pass after 660 outputs; two samples do not establish a sustained growth rate.
- **Not measured yet:** the slides pack's own render cost, and container limits.

All figures are medians on one Apple M4 Pro, except bundle sizes, which are measured once and repeat exactly with the same resolved dependencies, esbuild and Node (gzip uses Node's own zlib). Expect slower hardware to take longer; memory carries across machines better than time does. [Sizing a host](sizing.md) turns the numbers into guidance, and [Raw results](results.md) holds the tables from the committed baselines.

## What each suite claims

Every scenario runs in its own fresh Node process, started with `--expose-gc --disallow-code-generation-from-strings` and `NODE_ENV=production`, so React and other dependencies load their production builds, as a production host's do. A child inherits the rest of the environment, and the result records `NODE_OPTIONS` when it is set, since a preload changes what a load measures. Each scenario runs several times, and the tables show the median. Peak RSS is the process's high-water mark (`process.resourceUsage().maxRSS`), so it includes Node itself.

| Suite       | Claims                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Does not claim                                                                                                                                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load`      | What `require` of each public entry a host loads costs before any call: time, CommonJS modules loaded, heap held after a GC, and RSS. It covers the SDK's own packages and each [pack config](#benchmarking-a-pack)'s entries. `host:*` rows load what a host needs besides a pack, and each `<pack>:host` row adds that pack to the SDK and the runtime.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | What an ESM bundle costs; `size` measures that. Rows overlap, so they don't add up. ES modules a CommonJS entry loads, which `require.cache` doesn't list. `./testing` entries and the Studio's CLI, which no host loads. For a pack bundled from source, what transpiling it costs.                     |
| `size`      | What each public entry adds to a host that bundles it, for Node and for the browser: minified and gzipped bytes of an esbuild bundle of its ESM build, measured once since sizes don't vary. It also gives the entry's own share and the largest packages it pulls in. It covers the SDK's own packages and each pack config's entries. The entry's peers, React and zod stay external.                                                                                                                                                                                                                                                                                                                                                                                                                                                    | What a peer adds: the Elastic Charts engine's rows exclude `@elastic/charts`, and takumi's excludes its native binary. How a host's own bundler splits or tree-shakes an import.                                                                                                                         |
| `charts`    | What drawing charts costs a server, as a render service draws them: validate, resolve each chart's Scene, draw it with an engine, and rasterize it with takumi to PNG, with Inter Latin registered once. Rows come from each [pack config](#benchmarking-a-pack) that marks a charts pack, drawn with no engine, and each that names an engine. Each row stops at one stage: a `resolve` row calls `resolveChart` once, and every other row renders the whole `snapshot` surface, which validates again and may resolve more than once. So compare an engine row with the no-engine row over the same charts for what the engine adds. An engine row fails unless the engine draws every chart. Each render starts in a new task, as a request does, so the charts pack's per-task scene cache can't serve one render's Scene to the next. | Per-stage peak memory inside one process: peak RSS only rises, so each stage gets its own row instead. The engine's drawing apart from the rest of the `snapshot` surface. What a browser engine costs drawing in a page. Fonts past Inter Latin, or PDF; the `takumi` suite measures takumi on its own. |
| `takumi`    | What takumi costs on its own: the parent renders the slides pack's 33-slide `isomer-every-surface` deck with the `snapshot` surface once, and each child loads only takumi, registers the theme's font faces and draws that input to PNG, SVG or PDF. Rows cover loading, registering fonts, the first and later draws, 20 repeated passes with and without takumi's cache, bursts, and the PDF worker's start, reuse and `close()`. Memory is RSS, which holds takumi's native memory and the PDF worker's.                                                                                                                                                                                                                                                                                                                               | What the slides pack costs to render, or any other pack. Heap past the main thread's. Whether RSS growth under repeated draws is a leak or the allocator keeping pages: macOS seldom returns them. A bound: it is report only for now.                                                                   |
| `synthetic` | What the SDK and runtime cost on their own. It uses a generated pack whose renderers each return one element or line, swept one axis at a time: primitive types, nodes (8 label characters each), nesting depth up to 24 levels, and label characters. Every composition uses one of the pack's types, so the primitive axis changes only the pack, and assembling excludes defining the pack.                                                                                                                                                                                                                                                                                                                                                                                                                                             | What a real pack costs. A real pack's schemas and renderers add their own cost on top. Rendering apart from validating: each surface's `render` validates first, so its column includes a validate. Depth past 24 levels.                                                                                |

Times measure the machine they ran on. Compare them within one environment, never across environments. Memory moves less between machines, but still differs by platform and allocator.

## Running a suite

Build first, because the suites load the built CommonJS packages:

```sh
pnpm build
pnpm --filter @elastic/isomer-benchmarks bench load
pnpm --filter @elastic/isomer-benchmarks bench synthetic --runs 3 --scenarios nodes-10,nodes-4000
```

| Option              | Default                 |                                                                                                                 |
| ------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--config <file>`   | this repository's packs | A [pack config](#benchmarking-a-pack) to measure, for `load`, `size` and `charts`. Repeat it for several packs. |
| `--runs <n>`        | 5, or 3 with `--check`  | Fresh processes per scenario, at least 1.                                                                       |
| `--scenarios <a,b>` | all                     | Only these scenarios.                                                                                           |
| `--write <file>`    |                         | Also write the full result as JSON: environment, every run, and the summary.                                    |
| `--json`            |                         | Print the JSON instead of the Markdown table.                                                                   |

`--config` and `--write` paths are relative to the directory you ran the command in, even through `pnpm --filter`; from another package's script, that package's directory. `bench smoke` runs one child of each suite's first and last scenario, to check every suite still runs; `pnpm check:benchmarks` runs it in CI.

## Comparing two builds of a package

`bench compare` answers what changes when one dependency changes, such as a pull request to `@elastic/charts`. It runs suites against the build that is installed and against another build of the same package, and reports each side's medians and the change between them:

```sh
pnpm --filter @elastic/isomer-benchmarks bench compare load,charts \
  --swap @elastic/charts=../elastic-charts/elastic-charts-73.5.1.tgz
```

| Option                                                   | Default |                                                                                                                                                      |
| -------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--swap <package>=<path>`                                |         | The package to compare, and its other build: a directory holding its `package.json`, or a tarball from `npm pack`. Required, once.                   |
| `--alias <from>=<to>`                                    |         | On the swapped side only, resolve CommonJS `from` as `to`. ESM imports are unchanged. Repeat for several.                                            |
| `--config`, `--runs`, `--scenarios`, `--write`, `--json` |         | As for a suite. `--scenarios` may name scenarios of any suite given. `--write` writes both sides' runs, the comparison and the parity check as JSON. |

- **Swapping.** Every installed copy used by the selected workloads is swapped. The other build is copied beside each copy without its own `node_modules`, and a copy's own `node_modules` stays linked into it, so both sides resolve the same dependencies. Between rounds the two trade places by renaming, and each side's scenarios are prepared afresh, in a fresh process, against its own build. Once the run ends or fails, or on Ctrl-C or `SIGTERM`, the installed build goes back and the copy is removed; the installed build is never deleted. A child that ignores cancellation is killed after a one-second grace period.
- **Discovery.** Fresh unmeasured children exercise the selected suite rows on both sides. Node traces their actual CommonJS and native ESM resolutions, and esbuild reports the actual files it bundles, using each side’s own package scopes, conditions, peers, aliases, and loaders. Preparation and parity children are audited too, including failures and inlined TypeScript inputs. Parity completes during discovery, before timed rounds. Probes add workload executions excluded from all measures and declared run counts. A newly found copy restores packages and restarts with that copy staged; different installed versions refuse the comparison. Actual CommonJS loads are also checked after measures are captured. Discarded rounds are excluded from the reported medians. Resolve-only chart rows do not require Takumi. Isolate workloads that resolve different installed versions. Asset-only comparisons require a consumed path that retains package ownership. For an asset symlinked outside its package, read the package-owned path directly; `require.resolve()` erases that link ownership. Lookup diagnostics are advisory: discovery tries compatible installed copies first and removes any advisory copy that no workload probe consumed before timing. Each staged copy must be consumed in the final discovery pass or have a previously observed load reach an optional import failure in the candidate. Discovery cannot guarantee that timed children bypass persistent caches; isolate or clear those caches before comparing. Repeated staging states without new evidence fail with a diagnostic. Discovery refuses after 32 revisits to previously staged package sets, even when new request evidence keeps appearing. Discovering additional copies does not consume the revisit budget. An overall 256-pass limit also bounds workloads that continually create new copies. Worker threads inherit tracing. Workers with a custom environment or Node flags, and forked Node processes, are refused because their dependency loads cannot be audited reliably.
- **Recovering.** A run that was killed outright leaves the installed build at `<dir>.isomer-bench-installed`, or the other build's copy at `<dir>.isomer-bench-swapped`, beside the package. The next `compare` refuses to start and says, per copy, what to remove and what to move back. A lock refusal includes recovery paths as conditional steps: follow them only after confirming the process has ended, then remove its `.isomer-bench-lock` directory.
- **Isolation.** The swap is in place, so any other build or test using the same install loads the other build or finds the package missing while it runs. Each comparison acquires exclusive locks before staging; overlapping comparisons refuse the run. Normal interrupts during staging remove partial candidates and release the locks. Run `compare` in a checkout and install of its own, or stop everything else that uses this one.
- **Alternating.** Each round runs every scenario once per side, and the side that goes first alternates by round, so drift over a long run, such as the machine warming up, falls on both. A deterministic suite such as `size` runs once per side.
- **Drawing parity.** When a config names a chart engine, `compare` captures the installed charts pack’s example corpus once and draws those same inputs light and dark through the `snapshot` surface and to PNG at 1× with each build, and hashes each example's markup (with the engine's stylesheet) and PNG. It names each example whose markup or PNG differs, that only one side drew, or that either side failed to validate or draw, and exits with status 1 after the tables. A faster build that draws something different fails, however good its numbers. Engine drawings are counted separately from examples containing only pack fallbacks or empty grids. Engine config names must be distinct. Preparation plans and the shared corpus travel through temporary files, which are removed on success, failure, or interruption. Drawing coverage comes from serialized engine output: empty strings, arrays, fragments, and components returning nothing do not count. A separate fresh process checks coverage with temporary template markers, isolating engine module state without retaining marker records. Coverage follows the ordinary snapshot and PNG task boundaries. Hashes and PNGs use the ordinary, uninstrumented snapshot, preserving server-generated IDs; benchmark measurements use their existing rendering path. Only snapshot-visible charts are checked, including open grid sections; collapsed sections are exempt. Unsupported chart kinds retain their intentional pack fallback. An engine that claims support but renders no content fails; each example counts once even if both builds fail.
- **Aliases.** A build can change what an entry accepts as well as what it costs. `--alias` lets the swapped side load what a host would after adapting to it: for example, a `@elastic/charts` whose headless `renderChart` refuses a `<Chart>` from the main entry needs `--alias @elastic/charts=@elastic/charts/headless`, so the engine's components come from the headless entry. The alias is preloaded with `--require` in each child on that side; `load` counts modules after the preload, so it adds none. It reaches CommonJS resolution only, so `compare` refuses `--alias` with `size`, and with `load` when a config is built from source, since esbuild resolves those bundles.

The result names the commit and machine, as a suite's does. Compare its two sides with each other, not with a baseline: both ran in the same session on the same machine, and a baseline didn't. `compare` writes no baseline; drawing parity determines its exit status.

## Benchmarking a pack

Any primitive pack can be measured, including one in another repository. Give it an `isomer-bench.config.cjs` in its package directory that names what a host imports:

```js
/** @type {import('@elastic/isomer-benchmarks').BenchConfig} */
module.exports = {
  name: 'components',
  entries: ['@kbn/isomer-components'],
  build: 'source',
};
```

- `name` labels the pack's rows: lowercase letters, digits and dashes.
- `entries` are specifiers, of letters, digits and `@ . / _ -`, resolved from the config's directory, so they load the copies that pack's host would. Each one needs a name no other config or core package uses; a repeated name refuses the run. The first entry is the pack's main one, which its `<name>:host` row loads with the SDK and the runtime, also resolved from there. A pack with no runtime installed beside it gets no host row.
- `charts: {}` marks a charts pack for the `charts` suite, which draws its examples with no engine. `charts: { engine: './bench/engine.cjs' }` instead names a module, relative to the config, that exports `createRenderers()`, the scene renderers to draw with, and optionally `stylesheet(theme)`, CSS the engine's markup needs on `snapshot`. The suite then draws with that engine, resolving the charts pack, the runtime and takumi from the config's directory. An engine row fails unless the engine draws each chart in it. The `draw` and `engine` rows draw the metric and xy examples; every other engine row draws only xy charts, so an engine that draws xy alone runs those with `--scenarios`, and an engine for other kinds alone has no row to run.
- `bounds` holds, per suite, the most each of this config's scenarios may reach; see [Bounds](#bounds).
- `build: 'source'` is for a pack whose entries are TypeScript that its host transpiles, such as a Kibana package. For `load`, each picked entry is bundled with esbuild to one CommonJS file under the pack's `node_modules/.cache/isomer-benchmarks/<name>/`, then loaded. What resolves to TypeScript is inlined. Everything else stays external at the path Node's `require` resolves from its importer, so it loads the CommonJS build and the copy the host would. Its rows exclude what transpiling would cost. The default, `built`, loads entries as they are. `size` ignores `build`: it bundles every entry the same way, TypeScript included, with everything but the entry's peers, React and zod counted.
- `nodeOnly` lists the entries that run only on Node. `size` gives them no browser bundle, and `check:size` asks them for no browser bound.

Then point `load` at it from this repository's root, here with Kibana checked out beside it:

```sh
pnpm --filter @elastic/isomer-benchmarks bench load --config ../kibana/x-pack/platform/packages/shared/isomer/isomer-components/isomer-bench.config.cjs
```

The suite reads a config in the parent process. A child gets only what to load and where to resolve it from, and writes its record on its own file descriptor, so a config's imports stay out of the numbers and what a pack logs stays out of the record. A pack that logs while it loads still pays for that logging in its own rows. The result records each pack's own SDK and runtime versions beside this repository's. The `synthetic` suite measures its own generated pack and takes no `--config`.

This repository's packs keep their configs beside their `isomer-studio.config.ts`. They are the configs the suites use when no `--config` is passed, and the configs the baselines record.

## Refreshing the baselines

`baselines/<suite>.json` holds one full result per suite, with the environment it ran in, including the commit checked out and whether tracked files differed from it. Commit any change to a suite or to what it measures first, then rebuild the checked-out commit with `pnpm build` (the ignored `lib/` files are what the suites execute), so a baseline recorded from that clean tree names the commit that reproduces it; the results page says when one was recorded with uncommitted changes, or the checkout changed while it ran. Baselines, `docs/results.md` and its assembled copy don't count as changes, so suites can be refreshed one after another and committed together. Those are two checks, before the run and after it, so an edit made and undone in between goes unnoticed: leave the checkout alone while a suite runs. The commit covers this repository alone: for a pack measured through `--config` from another checkout, record that checkout's commit and state yourself. [Raw results](results.md) is generated from those files' raw runs and the suites' own descriptions. From this repository's root:

```sh
pnpm build
pnpm --filter @elastic/isomer-benchmarks bench load --write packages/isomer-benchmarks/baselines/load.json
pnpm --filter @elastic/isomer-benchmarks bench report
pnpm docs:assemble
```

Commit the baseline, `docs/results.md`, and the assembled copy under the root `docs/`. `report --check` fails when the page no longer matches the baselines, and `pnpm docs:check` when the assembled copy is stale; `pnpm check:benchmarks` runs the first in `pnpm verify` and in CI. Before you commit a refreshed baseline, explain in the pull request any measure that moved by more than run-to-run noise, and say which environment the numbers came from.

## Bounds

A bound is the most a scenario's median may reach, per measure. `bench <suite> --check` runs only the bounded scenarios and fails when a median is over its bound. Since it runs only those, it takes no `--scenarios`, and its `--write` may not go to `baselines/`, since a baseline needs every row. It also fails when a bound names a scenario or measure the run didn't produce, so a bound can't pass by going unmeasured, and when nothing bounds the suite. A config whose `bounds` names anything but a suite is refused when it loads.

Bounds live with what they hold. A pack or engine keeps its own in its config's `bounds`, keyed by suite and then by scenario, and gates itself from its own `bench:check`:

```js
module.exports = {
  name: 'charts-elastic',
  entries: ['@elastic/isomer-charts-elastic'],
  charts: { engine: './bench/engine.cjs' },
  bounds: { charts: { 'charts-elastic:one': { peakRssMb: 320 } } },
};
```

```json
"bench:check": "node ../isomer-benchmarks/cli/run.cjs charts --check --config isomer-bench.config.cjs"
```

Bounds on what this package measures itself are in `bounds/<suite>.json`, which `--check` adds when no `--config` is passed.

| Gate                | Holds                                                                                                                                                                                                                                                                                                                                  | Runs in              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `pnpm check:size`   | Each entry's minified Node and browser bundle bytes (`nodeKb`, `browserKb`), from `bounds/size.json`. Every entry needs a bound for each size it has, so a new entry fails until a bound names it                                                                                                                                      | `pnpm verify` and CI |
| `pnpm check:memory` | Each bounded chart scenario's peak RSS (`peakRssMb`), and for the largest, the peak above what loading holds (`renderRssMb`), from the charts pack's and the Elastic Charts engine's configs. It runs only those scenarios; others, such as `budget-grid` and `burst-limited`, appear only in `pnpm bench charts` and the results page | `pnpm verify` and CI |

A bound is about twice the measured median, rounded up to 10. That still catches an entry that newly pulls in a dependency as large as itself. Sizes don't vary by machine with the same dependencies and toolchain, so a size bound can be set from any machine; a memory bound comes from the CI host. Timing is recorded and never gated.

To change a bound, change the code or the dependency first. Then refresh the baseline, and raise the bound in the same pull request with the reason.
