# Benchmarks instructions

Read the [root instructions](../../AGENTS.md) first.

## Read before changing

- What each suite claims and doesn't: [What each suite claims](../../docs/benchmarks/index.md#what-each-suite-claims).
- Baselines and the generated results page: [Refreshing the baselines](../../docs/benchmarks/index.md#refreshing-the-baselines).
- Host guidance drawn from the numbers: [Sizing a host](../../docs/benchmarks/sizing.md).

## When changing this area

Measure through public entries of the built packages only, in a fresh child per run. A suite that imports source, or reuses a process across runs, measures something else.

A suite reads pack configs in the parent and hands each child a JSON spec; never load a config in a child. Keep suites pack-agnostic: what a pack needs belongs in its config, not in a suite.

`compare` measures two sides by running `bench` for each: another checkout's own, or this one's with each side's pack configs. Keep it that way: never teach it how a side is installed, and never change one to measure it. What a side loads is decided by how its checkout was installed and built.

The harness is private and runs from documented commands. Support what [the docs](../../docs/benchmarks/index.md#running-a-suite) say it supports, and stop with a clear error on anything else rather than handling it.

Yield or use fresh inputs between iterations wherever a package caches per task or by identity (the charts scene cache, the runtime's authoring context), or warm numbers are cache hits.

`docs/benchmarks/results.md` is generated: change the suite or the baseline, then run `bench report`. Explain any measure that moved beyond run-to-run noise before committing a refreshed baseline, and name the environment it came from. Never refresh one suite's baseline on a different machine from the others without saying so.

Set a bound at about twice the measured median, and change one where it already lives, since a measure bounded in two places fails as bounded twice ([Bounds](../../docs/benchmarks/index.md#bounds)). A chart scenario's memory bound lives in its pack's or engine's config `bounds`, checked by that package's `bench:check`. Bundle-size bounds, the chart packages' entries included, live in `bounds/size.json`, checked by `pnpm check:size`. A memory bound comes from numbers on the CI host; a size bound from any machine. Never gate timing.

## Evidence required

Run the affected suite at least twice and confirm the medians agree within noise. Run `bench report --check`, and the package's unit tests for anything in `src/`.
