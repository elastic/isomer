# Contributing to Isomer

Read [AGENTS.md](AGENTS.md) first: conventions, invariants, and where things live, written for a human contributor and a coding agent alike.

## Development

Prerequisites: Node.js 22 or later (see `.nvmrc`) and pnpm via Corepack.

```sh
corepack enable
pnpm install
pnpm exec playwright install chromium
pnpm verify
```

The Playwright install is a one-time step that downloads the Chromium `verify` drives; on Linux, add `--with-deps`.

`pnpm verify` is the full local gate: typecheck, lint (ESLint with Prettier as a rule, markdownlint, and license headers), tests, the ESM and CommonJS build, and the `check:*` scripts (export parity, package exports, emitted declarations, pack contents, module graph, packed consumer), the Studio's browser tests, `pnpm licenses:report --check`, and `check:memory`, which holds the charts pack's server-side PNGs, and each chart engine's, to peak-RSS bounds through the benchmarks' `charts` suite, `check:size`, which holds each public entry's bundle bytes to `packages/isomer-benchmarks/bounds/size.json`, and `check:benchmarks`, which runs each benchmark suite once and checks the results page against its baselines. CI runs the same scripts, split across parallel jobs: `verify:static` and `verify:packed` on the `.nvmrc` Node (22), which the release runs on; each Vitest project, `test:browser`, and `check:memory` on Node 24; and `check:studio-consumer` on Node 22.13.0, the `engines` floor, because consumers install the packed Studio on their own Node.

`pnpm verify:fast` is the inner loop: the build, then typecheck, lint, and the license check side by side, then the tests, which resolve packages through their built `lib`. It skips the packed checks and the browser tests, so run `pnpm verify` before opening a PR, except for [prose-only changes](#prose-only-changes). ESLint caches results in `node_modules/.cache/eslint/` and rechecks only files whose content changed, so a type-aware rule can miss an error that a change in another file causes; delete the cache, or let CI's fresh run catch it.

CI also runs the typecheck, the node tests, and the packed consumer check at three peer targets, each on its own Node: `floor` (the lowest versions the published peer ranges admit) on Node 22.13.0, `kibana` (what elastic/kibana pins on `main`) on the Node in Kibana's `.nvmrc`, and `latest` (the highest versions they admit) on Node 26. The ruleset on `main` and the `N.N` branches requires `floor`; `kibana` and `latest` do not gate merges, and the final `verify` job requires only the jobs that split `pnpm verify`. To reproduce one, run `node scripts/apply_peer_target.js <target>` and `pnpm install --no-frozen-lockfile`, then restore `package.json` and `pnpm-lock.yaml`.

Useful individual scripts:

- `pnpm test` — unit tests
- `pnpm lint` / `pnpm lint:fix` — ESLint (including Prettier) and markdownlint. Typed linting over the whole repo needs about 5 GB of heap, more than Node 22's default, so `lint:es` sets 6 GB ([#625](https://github.com/elastic/isomer/pull/625)).
- `pnpm studio:dev` — the Studio for the root `isomer-studio.config.ts`, which gathers the in-repo packs, run from the Studio's TypeScript source so edits to the Studio and to the pack both hot-update without a reload. Extra flags pass through, for example `pnpm studio:dev --port 5180`. Run `pnpm build` once first; edits to the SDK or runtime need it again.
- `pnpm test:browser` — the Playwright tests in Chromium: the Studio's `dev` server and static build, the charts pack's layout of chart sizes (`packages/isomer-primitives-charts/e2e`), and the Elastic Charts engine's Node drawings against its browser ones (`packages/isomer-charts-elastic/e2e`). Arguments filter them all; a suite with no match is skipped, and the command fails only when none matches
- `pnpm check:studio-consumer` — installs the packed Studio with npm outside the workspace, then runs `check`, `build`, and the browser test against a consumer's own config
- `pnpm build` — every package's ESM, CommonJS and declaration builds (see below)
- `node scripts/container_floor.cjs -- <command>` — the smallest container memory limit a command runs in, in this repository built on Linux by `scripts/container/Dockerfile`, under the default profile, Kibana's render-process heap flags, `MALLOC_ARENA_MAX=2`, or both. It needs Docker, reports which of the kernel and V8's heap limit stopped the command below the floor, and gates nothing; the script's header gives an example
- `pnpm licenses:report` — regenerate `THIRD_PARTY_LICENSES.md` and `NOTICE.txt` for the workspace, and each published package's own, scoped to what a consumer installs with it for the workspace, and for each published package scoped to what a consumer installs with it
- `pnpm docs:dev` — serve the docs site, built from `docs/docset.yml`, with live reload (`docs-builder serve`, <http://localhost:3000>). Requires the [docs-builder](https://github.com/elastic/docs-builder) binary (`curl -sL https://ela.st/docs-builder-install | sh`)

### Prose-only changes

Documentation and instruction prose alone do not require the full local gate, including before a PR. Run `pnpm lint:md` and `git diff --check`, and check changed local links and section anchors. The Markdown configuration excludes `.github/**`; validate changed instructions there explicitly.

Run `pnpm review-instructions --check` when implementation instructions change. For `.libra/` edits, first regenerate with `pnpm review-instructions`.

Executable examples, config, generators, and build behavior are not prose-only. Report commands/results and omitted checks; CI still runs the full gate.

## The build

`pnpm build` runs each package's `build` in dependency order, the way `elastic/eui`'s packages build. `build:clean` empties `lib/`; `build:compile` runs Babel over `src` for CommonJS in `lib/cjs`; `build:compile:esm` runs `tsc -p tsconfig.esm.json` for ESM in `lib/esm`; `build:types` runs `tsc -p tsconfig.types.json` for declarations in `lib/cjs`. The SDK's `build:bundle` replaces `lib/cjs/render/markdown/parsers.js` with one esbuild bundle of the ESM-only GFM packages it re-exports, and `check:module-graph` fails if any module the SDK's CommonJS entries reach still requires one of them. A package with a hand-written `.cjs` module copies it into `lib/cjs` with `copy-files`, and the Studio writes its prebuilt app to `lib/app` with `build:assets`.

The ESM keeps extensionless relative imports, so it is for bundlers: Node loads the CommonJS build, and every export maps `types`, `module`, `node`, `import`, `require` and `default`. `module`, which bundlers set and Node does not, names the ESM, so a bundle for Node keeps it; `node` comes next and names the CommonJS build, so a native `import()` in Node gets that, with every name `require()` exports. esbuild given its own `conditions` for a Node target drops `module` unless the list names it, and then bundles the CommonJS build. `check:export-parity` holds every manifest to that shape, `check:exports` requires each export, and `check:pack-consumer` requires and natively imports each packed export, bundles its ESM with esbuild for Node and the browser, and compiles its declarations under `node10`, `nodenext` and `bundler` resolution.

Kibana's build deletes files and directories from `node_modules` by name, in any case: `examples`, `docs`, `test`, `bin`, `coverage`, `benchmarks`, `*.development.js` and the rest of `KIBANA_CLEAN_PATTERNS` in `scripts/packed_files.js`, Kibana's own list, matched with picomatch as Kibana matches it. No source that ships carries one of those names, and `check:pack-contents` fails a tarball with runtime code Kibana would delete. A file named for a directory on the list is fine (`examples.ts`), and a manifest's `bin` target directly under `bin/` is exempt. The check packs without running scripts, so a published package defines no publish lifecycle script (`prepublish`, `prepare`, `prepublishOnly`, `prepack`, `postpack`, `publish` or `postpublish`): what ships is what `pnpm build` leaves on disk.

## Adding a package

Create `packages/<name>` with a `package.json` that declares the `build`, `build:*` and `typecheck` scripts, plus `tsconfig.json`, `tsconfig.esm.json`, `tsconfig.types.json`, and `babel.config.js` modeled on a sibling. Then, by hand: add its docs under `docs/<name>/` with a `toc.yml` and a `toc: <name>` entry in `docs/docset.yml`, a package README that links to the docs site by absolute URL (`check:pack-contents` fails a relative link out of the tarball), a `workspace:*` devDependency to the root `package.json`, and a paragraph to `AGENTS.md`. Everything else (typecheck, tests and their source aliases, the license report, and the `check:*` scripts) derives from `packages/*`.

## Releasing

A release never commits to `main`, publishes through npm trusted publishing only, and starts from a dry run. [RELEASING.md](RELEASING.md) is the runbook.

## Pull requests

- Use [conventional commits](https://www.conventionalcommits.org/). `feat:` and `fix:` drive the next release version when they change a published package.
- Cover behavioral changes, reusing sufficient existing tests where appropriate.
- Run `pnpm verify` before opening a PR, except for [prose-only changes](#prose-only-changes).

## License headers

First-party source files carry:

```ts
Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
or more contributor license agreements. Licensed under the Elastic License
2.0; you may not use this file except in compliance with the Elastic License
2.0.
```

Licensed under the Elastic License 2.0 (SPDX: `Elastic-2.0`). See [`LICENSE.txt`](LICENSE.txt). `pnpm lint:fix` inserts a missing header. Do not stack a second one.
