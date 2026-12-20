# Releasing

How a release of the workspace packages is cut, and the follow-through once the repository is public. Each item is enough for a human or an agent to act on without private context.

## Cut a release

A release never commits to `main`. Git tags track released versions, `scripts/semantic_release_workspace.js` writes the version into the workspace manifests when it publishes, and the notes land on the GitHub Releases page. That is why `package.json` says `0.0.0-development` and `CHANGELOG.md` is a pointer rather than a generated file — see the [semantic-release FAQ](https://semantic-release.org/support/faq/). It also sidesteps the org `Require a PR` ruleset, which rejects any push to `main` and covers `release/*` branch names too.

1. Confirm `main` is green and the release-driving commits since the last tag are the ones you intend to ship. [Prepare a release](#prepare-a-release) covers this and the next step, and opens the maintenance branch a minor release leaves behind.
2. Run **Publish a Release** (`release.yml`) with **dry_run** enabled. Releases are `workflow_dispatch` only; a push to `main` publishes only the snapshot below, never a release. This exercises `pnpm verify` and semantic-release without tagging or publishing, and prints the notes. Read them: this is the checkpoint before anything is public. A counted commit that changes nothing a consumer installs, such as benchmark wiring in a package folder, still gets an entry; note it here and delete it from the GitHub Release body once step 4 creates the release. This dry run is safe before a Trusted Publisher exists: this repo publishes through `scripts/semantic_release_workspace.js` (`pnpm publish`), not `@semantic-release/npm`, so `prepare` and `publish` are skipped under `--dry-run` and nothing talks to the npm registry.
3. On npmjs.com, configure a Trusted Publisher for every non-private package under `packages/` (`@elastic/isomer-sdk`, `@elastic/isomer-runtime`, `@elastic/isomer-image-takumi`, `@elastic/isomer-primitives-charts`, `@elastic/isomer-charts-elastic`, `@elastic/isomer-studio`): GitHub Actions, repository `elastic/isomer`, workflow `release.yml`. Do this before a non-dry run, and before merging a change that makes a package public: that merge publishes the package in a `next` snapshot, and without a Trusted Publisher the publish fails with `E404` after the others are out. Publishing uses npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC) only (`id-token: write`); there is no `NPM_TOKEN` fallback. Provenance is emitted automatically under trusted publishing. The workflow installs `npm@^11.5.1` because pnpm 10 still shells out to that CLI.
4. Run it again with `dry_run: false` and the dry run's commit and version, using the command its job summary prints (see [Prepare a release](#prepare-a-release)). The run first repeats the dry run with those values, and stops before it writes anything (a tag, a channel note on an earlier tag, or a GitHub Release) unless it checks out that commit and calculates that version. That tags the version, publishes every non-private package under `packages/` to the npm registry under `latest`, creates the GitHub Release carrying the notes, and comments on and labels `released` each pull request in it, so `is:pr is:merged -label:released` lists what is still waiting.

If a publish fails partway, the tag is already pushed and semantic-release will not retry that version. Fix the cause, then either let the next release carry every package, or have an npm owner of the missing package publish it from the tag:

```sh
git checkout vX.Y.Z && pnpm install --frozen-lockfile && pnpm build
pnpm -r exec npm pkg set version=X.Y.Z
pnpm -r publish --access public --tag latest --no-git-checks
```

`pnpm -r publish` skips private packages and any package already on the registry at that version, so only the missing ones go out. Use `--tag latest` only when `vX.Y.Z` is the highest release tag; for a patch below a later release, as from a [maintenance branch](#ship-a-fix-to-an-earlier-minor), use `--tag maintenance-X.Y` so `latest` does not move back.

A package waiting for npm to seed its name stays `private` and carries `"isomer": { "unseeded": true }`, so `check:pack-contents`, `check:pack-consumer` and `licenses:report` already treat it as published. Once its name is seeded, configure its Trusted Publisher (step 3), then remove `private` and `isomer.unseeded` together; the next release publishes it at that release's version.

Releases come from `main`, and patches to an earlier minor from its maintenance branch (below). A `feat:` commit releases the next minor; while the package is pre-1.0, a `BREAKING CHANGE` footer or a `!` after the type (`feat!:`) also releases a minor and is listed under breaking changes in the notes. To cut `1.0.0`, change the `breaking` rule in `.releaserc.json` back to `major` and update `scripts/releaserc.test.js` to match. Only a commit that changes the folder of a package published now or at the last release, or a root build input in `BUILD_INPUTS` in `scripts/semantic_release_workspace.js`, counts toward the version or appears in the notes. A package's `THIRD_PARTY_LICENSES.md`, `isomer-bench.config.cjs` and `bench/` never count: the first is rewritten in every package by any dependency change, and the package neither builds nor packs the other two. For the root `package.json`, only the `build` scripts count; a `feat:` or `fix:` confined to the slides pack, docs, or tooling does not cut a release. The supported consumer install is `npm install @elastic/isomer-sdk` (and `@elastic/isomer-runtime`) from registry.npmjs.org. All published packages ship at the same version.

## Prepare a release

Run this before any release, from `main` or from a [maintenance branch](#ship-a-fix-to-an-earlier-minor). It ends in a report, not a publish, and each step is a command an agent can run with a maintainer's `gh` login.

1. **Dry-run the branch.** `gh workflow run release.yml --ref <branch> -f dry_run=true`, then follow the run on its page in the Actions tab: `gh` prints its URL, or open **Publish a Release** and pick the newest `workflow_dispatch` run on that branch by you. A failed run proposes nothing: fix the cause and dry-run again. A passed run's job summary says either **Nothing to release**, or **Proposed release** with the branch, the full commit SHA, the version, and the command that publishes exactly that commit at that version. The Release step's log carries the notes [Cut a release](#cut-a-release) asks you to read. A proposed version that is already tagged (`git ls-remote --tags origin v<version>` lists it) cannot release: see [Release a patch](#release-a-patch).
2. **When `main` reports a minor,** the line of its last release (`git describe --tags --abbrev=0 --match 'v[0-9]*' origin/main`) needs a home for later patches: [open its maintenance branch and label](#open-a-maintenance-branch) if they do not exist. `main` reporting `0.8.0` after `v0.7.3` opens `0.7` at `v0.7.3`.
3. **When a maintenance branch reports a patch,** check that the branch has [the release setup](#the-release-setup) and holds its line's latest tag, and that every pull request labeled for it is on it or has an open backport ([find pending backports](#find-pending-backports)). List the `fix:` and `perf:` commits on `main` since the line's latest tag that carry no label too, so a maintainer can decide whether they ship.
4. **Report** the version, commit, notes, and anything outstanding from steps 2 and 3. Publish only when a maintainer asks, with the command from the dry run's summary. A live run takes that commit and version as its `sha` and `version` inputs and stops before it writes anything when either is missing, the branch has moved past that commit, or semantic-release calculates another version. It checks them in a dry pass first because semantic-release can add an earlier tag to a new channel, such as `v0.6.2` to `maintenance-0.6` on the first `0.6` run after `0.7.0`, before it calculates the version. Each of those means the dry run is stale: dry-run again and review the new summary; never edit the inputs to match.

## Ship a fix to an earlier minor

Each minor has a maintenance branch named for it: `0.6` takes the patches to `0.6.x` once `main` holds features for the next minor. It is `0.6`, not `0.6.x`: semantic-release treats a branch named like a range as a maintenance branch only, and before `main` releases past it the branch must release as a release branch. The org rules that protect `main` cover `N.N` branches too, so everything on one lands by pull request, and the `Required checks for default branch` repository ruleset requires `verify`, `docs-builder`, and `peers (floor, node 22.13.0)` before it merges.

Backports are made by hand, by a maintainer or by an agent with a maintainer's `gh` login. Open every backport pull request with a person's token: one opened with a workflow's `GITHUB_TOKEN` starts no `ci` run, so its required checks never report.

### Open a maintenance branch

Open `X.Y` once `main`'s next release is a minor past it, at the line's latest release tag: `0.7` opens at `v0.7.3` if `main` released `0.7.1` to `0.7.3` before taking a feature. A branch opened at an earlier tag lacks those releases, and the branch rules give no way to add them later: they forbid pushing to it, and a squash merge would not bring the tags into its history. Opening the branch also creates its `backport:X.Y` label.

```sh
line=0.7
tag=$(git ls-remote --tags --refs origin "v$line.*" | sed 's|.*refs/tags/||' |
  grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1) &&
  : "${tag:?origin lists no v$line.* release tag}" &&
  git fetch origin "+refs/tags/$tag:refs/tags/$tag" &&
  { git ls-remote --exit-code --heads origin "$line" > /dev/null; found=$?; [ $found -le 2 ]; } &&
  { [ $found = 0 ] || git push origin "refs/tags/$tag^{commit}:refs/heads/$line"; } &&
  gh label create "backport:$line" --color 0052cc \
    --description "Backport to the $line maintenance branch" --force
```

The tag comes from the release tags `origin` lists, never a local one, and the fetch overwrites a local tag of that name. Each step runs only when the one before it succeeded: a failed lookup or fetch opens nothing, and an existing branch is left as it is.

An existing branch must hold its line's latest tag, `$tag` from the block above: `git fetch origin "$line" && git merge-base --is-ancestor "$tag" "origin/$line"`. One that does not, because `main` reverted its only feature and released a patch on that line itself after the branch opened, takes no more backports: release the line from `main` again, or open a new minor. The reverse case is in [Release a patch](#release-a-patch).

#### The release setup

A maintenance branch releases only with this setup: `release.yml`, which runs `scripts/release_branches.js`; the `N.N` branches in `.releaserc.json`; and `verifyRelease` and the dist-tag choice in `publish` in `scripts/semantic_release_workspace.js`. A branch opened at a tag cut after the setup reached `main` has it, and `git cat-file -e origin/X.Y:scripts/release_branches.js` succeeds. `0.6` predates it, so it takes the setup once, in a pull request to `0.6` that cherry-picks the commit that added it, merged before any backport:

```sh
branch=backport/0.6/release-setup
git fetch origin main 0.6 &&
  setup=$(git log --diff-filter=A --format=%H origin/main -- scripts/release_branches.js | tail -1) &&
  : "${setup:?the release setup is not on main}" &&
  git switch -c "$branch" origin/0.6 &&
  git cherry-pick -x "$setup" &&
  git push -u origin "$branch" &&
  gh pr create --base 0.6 --head "$branch" --title "$(git log -1 --format=%s "$setup")" \
    --body "Backport of the release setup to \`0.6\`."
```

Each step runs only when the one before it succeeded. If the pick stops on a conflict, resolve it toward `main`'s version of the release files, then finish as in [Backport a fix](#backport-a-fix).

### Backport a fix

Label a pull request to `main` `backport:X.Y` to ask for its backport to `X.Y`, before or after it merges. Only a `fix:` or `perf:` belongs on a maintenance branch: a `feat:` or breaking commit stops its release. The one exception is a revert of a fix already on the branch: label the revert too, and backport it the same way. Title the revert's pull request `revert: <the original subject>`, as in `revert: fix(charts): export isoDateTimeEpoch (#599)`, not GitHub's default `Revert "…"`. Squash merges keep only the title, and only a `revert:` subject counts toward a release: semantic-release reads a `Revert "…"` subject as no type, so a branch whose only change since its last release is that revert reports nothing to release.

Once it has merged, cherry-pick its squash commit onto `backport/X.Y/pr-<number>` and open a pull request against `X.Y` under the original commit's subject:

```sh
line=0.6 pr=599
branch="backport/$line/pr-$pr"
sha=$(gh pr view "$pr" --json mergeCommit -q '.mergeCommit.oid // empty') &&
  : "${sha:?#$pr has not merged}" &&
  git fetch origin main "$line" &&
  git switch -c "$branch" "origin/$line" &&
  git cherry-pick -x "$sha" &&
  git push -u origin "$branch" &&
  gh pr create --base "$line" --head "$branch" --title "$(git log -1 --format=%s "$sha")" \
    --body "Backport of #$pr to \`$line\`."
```

Each step runs only when the one before it succeeded, so a failed fetch, an existing branch, or a conflicting pick pushes and opens nothing. Its pull request runs the ordinary `pull_request` `ci`, whose checks the ruleset requires.

Keep that subject. Squash-merging the backport appends its own number, `fix(charts): … (#599) (#610)`, and the original `(#599)` is what matches a branch commit to its pull request: squash merges here keep no commit body, so the trailer `-x` adds does not survive the merge.

If the pick conflicts, resolve it only when the fix still means the same thing on the branch, then finish in the same shell:

```sh
git cherry-pick --continue &&
  git push -u origin "$branch" &&
  gh pr create --base "$line" --head "$branch" --title "$(git log -1 --format=%s "$sha")" \
    --body "Backport of #$pr to \`$line\`."
```

When it depends on a feature the branch lacks, `git cherry-pick --abort`, comment on the original pull request, and leave its label, rather than backporting the feature. Review and merge a backport like any other pull request.

#### Find pending backports

A labeled pull request is pending until a commit on the branch carries its `(#number)`. This lists each one, with its backport pull request when one is open:

```sh
line=0.6
git fetch origin "$line" &&
  labeled=$(gh pr list --base main --state merged --label "backport:$line" --limit 500 \
    --json number,title --jq '.[] | "\(.number)\t\(.title)"') &&
  printf '%s\n' "$labeled" | grep . |
  while IFS=$'\t' read -r pr title; do
    git log "origin/$line" --format=%s | grep -qF "(#$pr)" && continue
    open=$(gh pr list --base "$line" --head "backport/$line/pr-$pr" --state open \
      --json number --jq '.[0].number // empty') ||
      { echo "#$pr (backport lookup failed) $title"; continue; }
    echo "#$pr ${open:+(backport #$open open) }$title"
  done
```

This lists the `fix:` and `perf:` commits on `main` since the line's latest tag whose pull request carries no `backport:X.Y` label:

```sh
line=0.6
tag=$(git ls-remote --tags --refs origin "v$line.*" | sed 's|.*refs/tags/||' |
  grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1) &&
  : "${tag:?origin lists no v$line.* release tag}" &&
  git fetch origin main "+refs/tags/$tag:refs/tags/$tag" &&
  labeled=$(gh pr list --base main --state merged --label "backport:$line" --limit 500 \
    --json number --jq '"(#0)", (.[] | "(#\(.number))")') &&
  git log --format='%h %s' "$tag..origin/main" |
  grep -E '^[0-9a-f]+ (fix|perf)(\([^)]*\))?: ' |
  grep -vFf <(printf '%s\n' "$labeled")
```

Each is a candidate, not a verdict: only one that changes a published package, by the rule in [Cut a release](#cut-a-release), releases anything.

Both lists stop before printing anything when the fetch or the label lookup fails, rather than print a list that is missing pull requests or that treats labeled ones as unlabeled. When the lookup of one pull request's backport fails, the first list marks that pull request instead.

### Release a patch

Unreleased patches on a maintenance branch are `git log v0.6.1..origin/0.6` (from the branch's latest tag), or the merged pull requests based on it that lack the `released` label. [Prepare the release](#prepare-a-release), then run **Publish a Release** with **Use workflow from** set to `0.6`, as a dry run first, then for real with the command its summary prints, as in [Cut a release](#cut-a-release). Releases run one at a time across branches, so a patch release and a release from `main` never race for `latest`.

`scripts/release_branches.js` picks how semantic-release runs on the branch. semantic-release caps a maintenance branch below `main`'s first release that the branch lacks, so until `main` releases past `0.6`, a maintenance branch could release nothing. Until then the branch runs as the only release branch: its patch is the newest release, published under `latest` and marked latest on GitHub. Once `main` has released `0.7.0`, the branch runs as a semantic-release maintenance branch: its patches publish under the `maintenance-0.6` dist-tag, not `latest`, and are not marked latest on GitHub. Either way a `feat:` or breaking commit stops the release: semantic-release rejects it once `main` has moved on, and `verifyRelease` does before that.

`main`'s next release is unaffected while it is a minor: the patch's tag is not reachable from `main`, so `main` still releases `0.7.0` from `v0.6.1`, and that release's notes list the fix again.

Once a maintenance branch has released, `main` must not release a patch on that line. If `main` reverts its only feature after `0.6` released `v0.6.2`, its next release starts from `v0.6.1`, the newest tag it can reach, and comes out as `0.6.2` again: the dry run proposes a version that is already tagged, and a live run fails when it pushes the tag. Nothing can give `main` the released tag's ancestry, since `main` takes only squash merges. Hold `main`'s release until it holds a `feat:` again, and release the line's patches from the maintenance branch until then, backporting as usual.

## Snapshots under `next`

Every push to `main` runs the **Changes** job in `release.yml`: `node scripts/publish_snapshot.js --since-next` applies the rule above that decides which commits cut a release to the changes since the commit `@next` was built from, read from the `g<sha>` suffix of each published package's `next` version, and only a push that would count runs the **Snapshot** job. Judging against `@next` rather than the previous push means the next push to `main` retries a snapshot that failed; a package with no `next` version, or `next` versions that disagree, always ship, and a commit `@next` already contains never does. A push `main` has already moved past never ships, since the newer push judges the same change. Snapshots publish from that file because npm Trusted Publishing is bound to it. The job waits for the `ci` run on the commit and stops unless it passes, so a failing commit is never published. If `main` has moved on by the time `ci` passes, or GitHub cancelled the run because it did, the push is superseded instead: the job publishes nothing and passes, and the newer push's snapshot publishes the change, so an older checkout never replaces a newer `next`. Otherwise it runs `pnpm build` and `pnpm check:pack-contents`, then `scripts/publish_snapshot.js`, which publishes every non-private package under the `next` dist-tag with no git tag, commit, or GitHub Release:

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
