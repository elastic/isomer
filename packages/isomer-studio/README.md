<!-- markdownlint-disable MD033 -->
<p align="center">
  <img src="https://raw.githubusercontent.com/elastic/isomer/main/docs/logo.svg" alt="Isomer" width="96" height="96">
</p>
<h1 align="center">@elastic/isomer-studio</h1>
<p align="center"><strong>isomer</strong> <i>n.</i> — one formula, many forms; the same composition rendered to every surface.</p>
<p align="center">
  <a href="https://github.com/elastic/isomer/actions/workflows/ci.yml"><img src="https://github.com/elastic/isomer/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/elastic/isomer/blob/main/LICENSE.txt"><img src="https://img.shields.io/badge/License-Elastic%202.0-blue.svg" alt="License: Elastic License 2.0"></a>
</p>
<!-- markdownlint-enable MD033 -->

A learning and testing shell for any Isomer pack: a Home page, a component gallery, Reference pages for each primitive, a Workbench for editing compositions, and a preview of every surface the runtime has. It ships as a command-line tool with EUI, Emotion and Monaco bundled in.

![The Workbench: a composition's JSX beside its Web, PNG, Slack, Markdown and text output](https://raw.githubusercontent.com/elastic/isomer/main/docs/studio/images/workbench.png)

## Get started

In a pack's package directory, create a config, then open the Studio:

```sh
npx @elastic/isomer-studio init
npx @elastic/isomer-studio
```

`init` writes `isomer-studio.config.ts` (`.js` without a `tsconfig.json`) that registers each pack the package's entry exports. The Studio uses the pack's own React 18, SDK and zod, and brings the runtime when the pack has none, so nothing needs installing first. The config takes its types from the SDK, so it type-checks without the Studio installed; a repository that bans default exports can `export const studioConfig` instead.

```ts no-check
// isomer-studio.config.ts
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StudioConfig } from '@elastic/isomer-sdk';

import { myPack } from './src/index';

export default {
  runtime: createIsomerRuntime({ packs: [myPack] }),
} satisfies StudioConfig;
```

```sh
npx @elastic/isomer-studio dev                                      # a local server with hot updates, the default
npx @elastic/isomer-studio build --out dist/studio --base /studio/  # a static site
npx @elastic/isomer-studio check --format junit --report report.xml # a headless CI gate
```

To try what has merged to `main` since the last release, run `npx @elastic/isomer-studio@next`, with any command and flags after it. `next` is a snapshot of every Isomer package, published on each push to `main` that changes one, as a prerelease of the patch after the latest release (`<major>.<minor>.<patch + 1>-main.<UTC commit time>.g<short sha>`) that `latest` and the latest release's caret range never select. The Studio still loads the SDK, and the runtime when the pack has one, from the pack, so a pack on a released SDK keeps it; install the SDK and runtime at `@next` as well to try their unreleased changes.

To pin a version, install it: `npm install --save-dev @elastic/isomer-studio @elastic/isomer-runtime`, then run `npx isomer-studio`; `init` then types the config with `defineStudioConfig`. In this repository, `pnpm studio:dev` runs it from source against the slides pack.

`check` validates and renders every example on every surface without a browser and exits 1 on any failure. In GitHub Actions, `elastic/isomer/.github/actions/isomer-studio` runs `check` and `build` and uploads the report and the site. Needs React 18 and Node 22.13 or later. Docs: [Isomer Studio](https://elastic.github.io/isomer/studio/). The reference pack's Studio: [elastic.github.io/isomer/studio-app/](https://elastic.github.io/isomer/studio-app/).

## What it shows

**Home** says what the Studio is for, searches the pack's primitives, links to the gallery, the Workbench, the composition editor and the docs, features a few primitives with live previews, shows a tile for each surface the runtime renders, and lists what the config loaded: packs, apps and views.

![Home: the hero, featured primitives with live previews, the surfaces, and what the config loaded](https://raw.githubusercontent.com/elastic/isomer/main/docs/studio/images/home.png)

**Views** lists each registered view in the sidebar. Its page edits the view's JSON input, requests it, and shows the composition on every surface with the validation findings; the host `context` is always `undefined`.

![A registered view's page: input editor, schema and outputs](https://raw.githubusercontent.com/elastic/isomer/main/docs/studio/images/views.png)

**Reference** teaches each primitive: its purpose, live examples on every surface, when to use it, and its props.

![The Reference page for the slides pack's pipeline primitive](https://raw.githubusercontent.com/elastic/isomer/main/docs/studio/images/reference.png)

The **Workbench**, above, edits a composition as JSX or JSON and shows it on every surface at once. Its **Composition** page edits a whole composition and shares it by URL, like the TypeScript Playground.

## License

Elastic License 2.0 (SPDX: `Elastic-2.0`). See [LICENSE.txt](LICENSE.txt).
