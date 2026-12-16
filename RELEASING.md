# Releasing

How a release of the workspace packages is cut, and the follow-through once the repository is public. Each item is enough for a human or an agent to act on without private context.

## Cut a release

A release never commits to `main`. Git tags track released versions, `scripts/semantic_release_workspace.js` writes the version into the workspace manifests when it publishes, and the notes land on the GitHub Releases page. That is why `package.json` says `0.0.0-development` and `CHANGELOG.md` is a pointer rather than a generated file — see the [semantic-release FAQ](https://semantic-release.org/support/faq/). It also sidesteps the org `Require a PR` ruleset, which rejects any push to `main` and covers `release/*` branch names too.

1. Confirm `main` is green and the release-driving commits since the last tag are the ones you intend to ship.
2. Run **Publish a Release** (`release.yml`) with **dry_run** enabled. Releases are `workflow_dispatch` only; a push to `main` publishes only the snapshot below, never a release. This exercises `pnpm verify` and semantic-release without tagging or publishing, and prints the notes. Read them: this is the checkpoint before anything is public. A counted commit that changes nothing a consumer installs, such as benchmark wiring in a package folder, still gets an entry; note it here and delete it from the GitHub Release body once step 4 creates the release. This dry run is safe before a Trusted Publisher exists: this repo publishes through `scripts/semantic_release_workspace.js` (`pnpm publish`), not `@semantic-release/npm`, so `prepare` and `publish` are skipped under `--dry-run` and nothing talks to the npm registry.
3. On npmjs.com, configure a Trusted Publisher for every non-private package under `packages/` (`@elastic/isomer-sdk`, `@elastic/isomer-runtime`, `@elastic/isomer-image-takumi`, `@elastic/isomer-primitives-charts`, `@elastic/isomer-charts-elastic`, `@elastic/isomer-studio`): GitHub Actions, repository `elastic/isomer`, workflow `release.yml`. Do this before a non-dry run, and before merging a change that makes a package public: that merge publishes the package in a `next` snapshot, and without a Trusted Publisher the publish fails with `E404` after the others are out. Publishing uses npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC) only (`id-token: write`); there is no `NPM_TOKEN` fallback. Provenance is emitted automatically under trusted publishing. The workflow installs `npm@^11.5.1` because pnpm 10 still shells out to that CLI.
4. Run it again with `dry_run: false`. That tags the version, publishes every non-private package under `packages/` to the npm registry under `latest`, creates the GitHub Release carrying the notes, and comments on and labels `released` each pull request in it, so `is:pr is:merged -label:released` lists what is still waiting.

If a publish fails partway, the tag is already pushed and semantic-release will not retry that version. Fix the cause, then either let the next release carry every package, or have an npm owner of the missing package publish it from the tag:

```sh
git checkout vX.Y.Z && pnpm install --frozen-lockfile && pnpm build
pnpm -r exec npm pkg set version=X.Y.Z
pnpm -r publish --access public --tag latest --no-git-checks
```

`pnpm -r publish` skips private packages and any package already on the registry at that version, so only the missing ones go out.

A package waiting for npm to seed its name stays `private` and carries `"isomer": { "unseeded": true }`, so `check:pack-contents`, `check:pack-consumer` and `licenses:report` already treat it as published. Once its name is seeded, configure its Trusted Publisher (step 3), then remove `private` and `isomer.unseeded` together; the next release publishes it at that release's version.

Releases come from `main`, and patches to an earlier minor from its maintenance branch (below). A `feat:` commit releases the next minor; while the package is pre-1.0, a `BREAKING CHANGE` footer or a `!` after the type (`feat!:`) also releases a minor and is listed under breaking changes in the notes. To cut `1.0.0`, change the `breaking` rule in `.releaserc.json` back to `major` and update `scripts/releaserc.test.js` to match. Only a commit that changes the folder of a package published now or at the last release, or a root build input in `BUILD_INPUTS` in `scripts/semantic_release_workspace.js`, counts toward the version or appears in the notes. A package's `THIRD_PARTY_LICENSES.md`, `isomer-bench.config.cjs` and `bench/` never count: the first is rewritten in every package by any dependency change, and the package neither builds nor packs the other two. For the root `package.json`, only the `build` scripts count; a `feat:` or `fix:` confined to the slides pack, docs, or tooling does not cut a release. The supported consumer install is `npm install @elastic/isomer-sdk` (and `@elastic/isomer-runtime`) from registry.npmjs.org. All published packages ship at the same version.

## Ship a fix to an earlier minor

When `main` holds features for the next minor and a fix must ship as a patch to the current one, release it from a maintenance branch named for that minor: `0.6` patches `0.6.x`. Name it `0.6`, not `0.6.x`; semantic-release treats a branch named like a range as a maintenance branch only, and before `main` releases past it the branch must release as a release branch.

1. Create the branch from the minor's last release tag, once: `git push origin v0.6.1:refs/heads/0.6`. The branch rules that protect `main` apply to it, so everything after this lands by pull request.
2. Bring `.releaserc.json`, `scripts/release_branches.js`, and the `verifyRelease` hook in `scripts/semantic_release_workspace.js` onto the branch if its tag predates them: cherry-pick the commit that added them in a pull request to `0.6`. A release tag from before them has no maintenance-branch support.
3. Land the fix on `main` as usual. Then cherry-pick it onto a branch from `0.6` (`git cherry-pick -x <sha>`) and open a pull request against `0.6`. Keep the `fix:` type; only fixes release from a maintenance branch.
4. Run **Publish a Release** with **Use workflow from** set to `0.6`, as a dry run first, then for real, as in [Cut a release](#cut-a-release).

`scripts/release_branches.js` picks how semantic-release runs on that branch. semantic-release caps a maintenance branch below `main`'s first release that the branch lacks, so until `main` releases past `0.6`, a maintenance branch could release nothing. Until then the branch runs as the only release branch: its patch is the newest release, published under `latest` and marked latest on GitHub. Once `main` has released `0.7.0`, the branch runs as a semantic-release maintenance branch: its patches publish under the `maintenance-0.6` dist-tag, not `latest`, and are not marked latest on GitHub. Either way a `feat:` or breaking commit stops the release: semantic-release rejects it once `main` has moved on, and `verifyRelease` does before that. `main`'s next release is unaffected: the patch's tag is not reachable from `main`, so `main` still releases `0.7.0` from `v0.6.1`, and that release's notes list the fix again.

## Snapshots under `next`

Every push to `main` runs the **Changes** job in `release.yml`: `node scripts/publish_snapshot.js --since <previous head>` applies the rule above that decides which commits cut a release, and only a push that would count runs the **Snapshot** job. Snapshots publish from that file because npm Trusted Publishing is bound to it. The job waits for the `ci` run on the commit and stops unless it passes, so a failing commit is never published; it then runs `pnpm build` and `pnpm check:pack-contents`, then `scripts/publish_snapshot.js`, which publishes every non-private package under the `next` dist-tag with no git tag, commit, or GitHub Release:

- Every package shares one version, a prerelease of the patch after the highest `v*` tag on any branch: `<major>.<minor>.<patch + 1>-main.<UTC commit time>.g<short sha>`. It sorts after that release and before the next one, and no `latest` or `^x.y.z` range admits it.
- Every `workspace:` dependency and peer resolves to that same snapshot (`workspace:*` exactly, `workspace:^` as `^<snapshot>`), so an `@next` set is one consistent build of `main`: `npm install @elastic/isomer-sdk@next @elastic/isomer-runtime@next` gets a matching pair, and the Studio's Takumi is the one it was built with.
- `npx @elastic/isomer-studio@next` works in a host still on released packages: the Studio loads the SDK, and the runtime when the pack has one, from the pack, so it runs against the host's copies; `npx` installs the `next` peers into its own cache, where nothing loads them. A Studio change that needs unreleased SDK or runtime code works there once the host installs those at `@next` too.

To publish one by hand, dispatch **Publish a Release** with **snapshot** enabled (and **dry_run** to only pack). Snapshots accumulate on the registry; `npm dist-tag ls @elastic/isomer-sdk` shows which one `next` points at.

## Move CI onto shared infrastructure

Pull-request checks currently run on GitHub Actions, which split the scripts `pnpm verify` runs across parallel jobs. A shared CI pipeline should call the same scripts.

- [`catalog-info.yaml`](catalog-info.yaml) is the service-catalog descriptor. Add a pipeline resource there when the pipeline exists.
- [`.buildkite/pull-requests.json`](.buildkite/pull-requests.json) is a disabled template for pull-request builds. Enable it and point `pipeline_slug` at the registered pipeline.

No check logic needs to be rewritten to change runners.

## Keep the license report current

`THIRD_PARTY_LICENSES.md` is the source and distribution dependency manifest. `NOTICE.txt` carries the product notice plus each runtime dependency's NOTICE and license text. After any dependency change:

```sh
pnpm licenses:report
```

Commit both files. CI fails `pnpm licenses:report --check` when they drift.
