---
navigation_title: The config
description: What an isomer-studio.config.ts exports, how previewExample and compose wrap examples, how apps add pages, and how the Studio loads the config in Node and the browser.
---

# The config

A config file default-exports its config, or exports it as `studioConfig`; the default export wins when there are both. `defineStudioConfig` returns its argument; it exists so the object is typed. The runtime exports are `defineStudioConfig` and `adoptStylesheet`. The types are `StudioConfig`, `StudioCompose`, `StudioPreset`, `StudioPresetFrame`, `StudioRuntime`, `StudioStylesheetFile`, `StudioTheme`, and, for [apps](#apps), `StudioApp`, `StudioAppPage`, `StudioAppProps`, `StudioAppSurface`, `StudioPreviewProps`, `StudioSurfaceProps`, `PreviewZoom` and `RenderPdf`. The SDK exports the same types, so a config types without the Studio installed; see [Typing the config](#typing-the-config).

A config lists [presets](#presets), the parts of a config packages ship, and the Studio builds the runtime from their packs and frames. The repository's Studio is two presets:

```ts
import { elasticChartsStudio } from '@elastic/isomer-charts-elastic/studio';
import { defineStudioConfig } from '@elastic/isomer-studio';

import { slidesStudio } from './packages/isomer-primitives-slides/studio/slides_studio';

export default defineStudioConfig({
  presets: [slidesStudio, elasticChartsStudio],
  images: false,
});
```

A config can instead build its runtime itself and set each field:

```ts
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { defineStudioConfig } from '@elastic/isomer-studio';

import { previewSlide } from './src/examples/preview_slide';
import { slideDeckFrame, slidesPack, slideStylesheet } from './src/index';

export default defineStudioConfig({
  runtime: createIsomerRuntime({
    packs: [slidesPack],
    frames: { slide: slideDeckFrame },
  }),
  stylesheet: slideStylesheet,
  previewExample: previewSlide,
});
```

| Field                                 | Required        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `presets`                             | No              | Packages' parts of the config, merged in order. See [Presets](#presets).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `runtime`                             | Without presets | The runtime from `createIsomerRuntime`. Its packs are what the Studio lists, and its surfaces are the previews it offers. Without it, the Studio builds one from the presets.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `title`                               | No              | Replaces the header, the page title, and the `check` report name. Defaults to `Isomer Studio`. Leave it unset to keep the product name; a runtime with more than one pack shows each pack in the nav.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `stylesheet()`                        | No              | The CSS the React preview needs. The Studio calls it once and adopts the result into each preview's shadow root.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `createReactContext(root, { theme })` | No              | Returns the render context the pack's renderers expect, inside the React preview's shadow root, after `stylesheet` is adopted there, for the Studio's color mode, `light` or `dark`; the Studio calls it again when the mode changes. Call `adoptStylesheet(root, css)` for any other CSS. Without it the Studio uses the runtime's live context for the shadow root, `runtime.surfaces.react.createLiveRenderContext(root)`, which a pack's `distillery` provides and which writes the CSS the render resolves into that root. Without either the context is empty, and without any of them or `stylesheet` the React preview shows the `html` surface instead, labeled **HTML (no React context)**. |
| `stylesheetFiles`                     | No              | CSS every preview and the page need, such as a chart library's: module paths resolved from the config, one per color mode, or CSS text. See [Stylesheet files](#stylesheet-files).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `previewExample(node)`                | No              | The composition one node is shown in on its own, such as a slide around it. The Studio adds the theme and puts several nodes in a `view`. See [`previewExample` and `compose`](#previewexample-and-compose).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `compose(nodes, { theme })`           | No              | Wraps example nodes in a composition, for full control. Wins over `previewExample`. Defaults to `{ type: 'view', body: nodes, theme }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `snapshotFrame(composition)`          | No              | The runtime frame a composition's `snapshot` preview and PNG use, by name; `undefined` keeps the runtime's `defaultFrame`. A PDF draws every page in its first page's. See [Frames per composition](#frames-per-composition).                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps`                                | No              | Pages that demonstrate the pack, listed in the nav and on Home. See [Apps](#apps).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `imageFonts`                          | No              | A module path, relative to the config, whose default export lists the takumi `FontLoader`s PNGs and PDFs draw text with. See [Image fonts](#image-fonts).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `images`                              | No              | `false` turns off PNGs and PDFs: no PNG previews, Decks PDFs or prerendered PNGs, and takumi never loads. See [Turning images off](#turning-images-off).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `featured`                            | No              | Primitive types Home features, in order. Without it Home draws six at random on each load. See [Featured primitives](#featured-primitives).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Typing the config

Run through `npx`, the Studio resolves its own `@elastic/isomer-studio` import when it loads the config, but the pack's type checker cannot, because the package is not installed. The SDK, which every pack has, exports the config's types, so a config can type itself with nothing more:

```ts
import type { StudioConfig } from '@elastic/isomer-sdk';

export default {
  runtime: createIsomerRuntime({ packs: [myPack] }),
} satisfies StudioConfig;
```

In JavaScript, annotate the export with `/** @type {import('@elastic/isomer-sdk').StudioConfig} */`. A repository that bans default exports, as Kibana's `import/no-default-export` does, exports the config by name instead, and needs no lint exception:

```ts
export const studioConfig = {
  runtime: createIsomerRuntime({ packs: [myPack] }),
} satisfies StudioConfig;
```

The SDK's `StudioConfig`, `StudioApp` and `StudioAppProps` take the runtime's type as an argument and default to `StudioConfigRuntime`, the packs and surfaces of what `createIsomerRuntime` returns. The Studio's own types are the SDK's with its `StudioRuntime` filled in. `defineStudioConfig` stays for a project that installs the Studio. The config's `createIsomerRuntime` import type-checks only when `@elastic/isomer-runtime` is installed; the Studio brings it at run time either way. `init` writes the SDK form unless the project installs the Studio; see [`init`](commands.md#init).

## Presets

A preset is what a package knows about showing its primitives: its packs and frames, its stylesheets, how one of its nodes is previewed, and its apps. A config lists presets in `presets`, and the Studio merges them in order:

| Preset field                             | How the Studio merges it                                                                                                                                                                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                                   | Required. Names the preset in the Studio's problems                                                                                                                                                                                                      |
| `packs`, `frames`                        | Without a config `runtime`, the runtime is built from every preset's packs and frames. The first preset's first frame is the `defaultFrame`                                                                                                              |
| `stylesheet`, `stylesheetFiles`, `apps`  | Joined in preset order, then the config's own                                                                                                                                                                                                            |
| `reactContext(context, { root, theme })` | Returns fields to set on the React preview's context, in turn, starting from the config's `createReactContext` or else the runtime's live context. The Studio sets them over the context without copying it, so a class-backed context keeps its methods |
| `previewExample(node)`                   | The first preset that returns a composition for the node wins; `undefined` leaves the node to the next, and a node none knows is previewed in a `view`                                                                                                   |
| `snapshotFrame(composition)`             | The first preset that names a frame wins                                                                                                                                                                                                                 |
| `featured`                               | Joined in preset order                                                                                                                                                                                                                                   |

A preset's `stylesheetFiles` paths resolve from the config, as the config's own do, so a package lists stylesheets of packages its consumer installs, such as its peers, or ships CSS text as `{ css }`; a problem with one names its place in the joined list, the presets' entries first. The config's own fields win: its `runtime` replaces the presets' packs and frames, and its `previewExample`, `snapshotFrame` and `featured` replace theirs. A runtime's frames share one theme type, so the Studio gives each preset's frame the theme keys every other frame's theme has, beneath its own: the slide deck frame carries the keys `chartsFrame` reads, and the reverse. Two presets that bring a frame of the same name, a preset without a `name`, or presets without packs and no `runtime` stop `dev`, `build` and `check`, which name each one; a browser hot update with one keeps the last config and shows why.

These packages ship presets:

| Preset                                     | From                                        | What it brings                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chartsStudio`, `createChartsStudio(pack)` | `@elastic/isomer-primitives-charts`         | The charts pack (or `pack`), `chartsFrame` as `charts`, its stylesheet, a chart previewed in a `view`, and a composition of charts alone drawn in `charts`. Charts draw their summary |
| `elasticChartsStudio`                      | `@elastic/isomer-charts-elastic/studio`     | `chartsStudio` with every preview drawn by Elastic Charts ([In Isomer Studio](../charts-elastic/index.md#in-isomer-studio))                                                           |
| `slidesStudio`                             | The slides pack's `studio/slides_studio.ts` | The slides pack, its deck frame as `slide`, its stylesheet, slide previews, six featured primitives and the Decks app                                                                 |

List one of `chartsStudio` and `elasticChartsStudio`: both bring the charts pack. A pack ships its own preset as an object typed `StudioPreset` from the SDK, so it needs no Studio installed; one whose apps import the Studio's types types the preset with `@elastic/isomer-studio`'s `StudioPreset`.

## `previewExample` and `compose`

Examples are nodes, not compositions. Every place the Studio needs a composition, the config's `compose`, or its `previewExample`, builds it: the gallery, the docs pages, the editor's preview, the PNGs a static build prerenders and every example `check` renders. A pack writes the envelope once and every mode agrees on it.

The default fits a pack whose primitives render inside a plain `view`. A pack whose frame requires a particular root says how one node is shown with `previewExample`. The slides frame draws exactly one `slideFrame`, so the slides `previewExample` wraps a lone node in a preview slide, and passes a node that is already a `slideFrame` through unwrapped. `compose` replaces both when a pack needs to shape several nodes too.

`compose` receives the theme the Studio is showing, `light` or `dark`, and puts it on the composition; with `previewExample`, the Studio does. That theme is the app's color mode, so previews always match the chrome around them. Light and dark are then different compositions, which is how a static build tells their PNGs apart.

## Frames per composition

A runtime with several frames draws `snapshot` in its `defaultFrame` unless a render names another. `snapshotFrame` names one per composition, for the `snapshot` preview, PNGs and `check`, so packs whose frames need different roots can share one Studio. A PDF is one document in one frame: every page draws in the frame its first composition names, so a PDF that mixes slides and charts fails the first frame's body rules. The charts preset draws a composition of charts alone in `chartsFrame`, and the repository's Studio draws everything else in the slide deck frame:

```ts
snapshotFrame: ({ body }) =>
  body.length && body.every(({ type }) => chartsPack.types.has(type))
    ? 'charts'
    : undefined,
```

A runtime's frames share one theme type. The Studio merges the theme keys of frames that presets bring; a config that builds its own runtime gives each frame the keys the others read.

## Stylesheet files

A pack whose renderers draw with another library, such as charts drawn with Elastic Charts, needs that library's stylesheet in its previews. `stylesheetFiles` lists that CSS: a module path, such as the package export `@elastic/charts/theme_only_light.css` or `./preview.css` beside the config, `{ light, dark }` paths when the library ships one stylesheet per color mode, or CSS text as `{ css }`. The Elastic Charts preset lists Elastic Charts' stylesheets and the rules they expect of a page, so a config that lists the preset lists nothing itself:

```ts
stylesheetFiles: [
  {
    light: '@elastic/charts/theme_only_light.css',
    dark: '@elastic/charts/theme_only_dark.css',
  },
  { css: ELASTIC_CHARTS_HOST_RULES },
],
```

Node resolves each path from the config, and `dev`, `build` and `check` stop at an entry that does not resolve to a `.css` file and name it. `dev` serves the files and `build` copies them into the site (see [Commands](commands.md#build)). The browser fetches the color mode's files and adopts them, in order, with any CSS text, into every React, HTML and Snapshot preview, the HTML that stands in for a React preview without a context included, before the preview's own styles, so the config's `stylesheet` and a pack's rules override a library's, and into the page, since a library's popovers, such as Elastic Charts' tooltips, portal to `document.body`. PNGs and PDFs draw with the same CSS, for the composition's color mode, ahead of the snapshot's own. A file is copied as it is, so it must not reference fonts or images by relative `url()`. A file that fails to load is named above the page, and the previews draw without it.

## Turning images off

`images: false` keeps the Studio in the browser. Node never loads `@elastic/isomer-image-takumi` or `imageFonts`, `build` writes no PNGs, PNG previews and PDF actions are hidden, and `dev` answers `/png` and `/pdf` with 404. The `snapshot` surface's markup still renders, and `check --png` refuses the config.

Toggling it in `dev` hot-updates in place, keeping the route and the editor's draft. Leaving `images` out keeps images on. Any value other than `true` or `false` stops `dev`, `build` and `check`; a browser hot update with one reports it and turns images off. An app that offers PNGs or PDFs should hide those actions when `rasterizePng` or `renderPdf` is absent, and fall back when a surface it is showing leaves `surfaces`, as Decks does.

## Featured primitives

Home features a few primitives, each as a card with a live preview of its first example and links to its Reference page and to the Workbench. `featured` names them by type, in the order they appear:

```ts
export default defineStudioConfig({
  runtime,
  featured: ['titleSlide', 'slideBulletList', 'slideSplitLayout'],
});
```

Without `featured`, Home draws six primitives at random each time it loads, so a pack with no opinion still shows its range. `dev`, `build` and `check` reject a `featured` entry that is not a string, that the runtime has no primitive for, or that is listed twice, and name it. A browser hot update with an invalid entry reports it, and leaves out an entry that is not a string or that the runtime has no primitive for.

## Apps

An app is a whole page of the Studio, such as a deck viewer. Each one gets a top-level nav entry beside Gallery, a link on Home, and a route at `#/app/<id>/`.

```ts
export default defineStudioConfig({
  runtime,
  apps: [
    {
      id: 'decks',
      title: 'Decks',
      description: 'Whole presentations, played one slide at a time.',
      load: () => import('./studio/decks_app'),
    },
  ],
});
```

| Field         | Required | What it does                                                                                                                        |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | Yes      | The route segment, matching `/^[a-z][a-z0-9-]*$/` and unique within the config.                                                     |
| `title`       | Yes      | The nav entry, the header's label while the app is open, and the link on Home.                                                      |
| `description` | No       | A non-empty string, shown as one line under the app's link on Home.                                                                 |
| `icon`        | No       | A `PrimitiveIcon`, held to the same rules as a primitive's icon by `check`. Without one, the nav and Home show the title's initial. |
| `load`        | Yes      | Imports a module whose default export is the app's page.                                                                            |
| `pages`       | No       | Nav rows under the app's own row. See [Pages](#pages).                                                                              |

`dev`, `build` and `check` reject invalid apps and name each one. A hot update with invalid apps keeps the last valid ones and shows why. `check` counts the apps but never calls `load`.

### Pages

An app can list its own pages in the nav, such as one per deck. The nav shows them without loading the app, so a config builds them from data it already imports.

```ts
pages: [
  { path: 'isomer', title: 'Isomer', section: 'Decks' },
  { path: 'distillate', title: 'Distillate', section: 'Decks' },
],
```

| Field     | Required | What it does                                                                                                       |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| `path`    | Yes      | Opens `#/app/<id>/<path>`. One or more non-empty segments, with no leading or trailing `/`, unique within the app. |
| `title`   | Yes      | The row's label. The nav filter matches it.                                                                        |
| `section` | No       | Pages with the same `section` are listed under it, in order of first appearance. Pages without one come first.     |

A page is current when the app's `path` equals the page's `path` or starts with it plus `/`. The longest match wins, so `isomer/3` keeps a page at `isomer/3` current over one at `isomer`. While a page is current, the app's own row is not. The collapsed rail shows only the app's row.

`dev`, `build` and `check` reject invalid pages as they do invalid apps, naming the app and the page's index.

### The page

The page is a React component, and the Studio hands it `StudioAppProps`:

| Prop             | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Preview`        | Renders pack output inside a shadow root, isolated from the app's styles and the Studio's. Pass `nodes`, which go through the config's `compose` or `previewExample` at the current theme, or a finished `composition`. `zoom` defaults to `fit`, and `maxHeight` caps a fitted preview's height. `heading={false}` leaves out the composition's leading title, as a slide shown on its own wants. `enhancements` are enhancement ids the surface renders with, such as the slides pack's `SLIDE_BUILDS`. `onCommit(root)` runs with the shadow root after each render commits, for a host step such as `showSlideBuild`. Without `createReactContext`, `stylesheet`, or a runtime live context, it shows the `html` surface, which gets `enhancements` but has no shadow root, so `onCommit` is never called. |
| `Surface`        | Shows a `composition` on one of `surfaces`, as the Studio's own previews do: `surface` picks it, `view` is `render` or `source`, and `zoom` and `heading` work as on `Preview`. `png` is drawn by the host.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `surfaces`       | The `{ id, label }` surfaces `Surface` can show, in the Studio's order: the runtime's, then `png` when the host rasterizes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `renderPdf`      | `renderPdf(compositions, { title })` resolves to a PDF `Blob`, a page per composition, drawn as PNGs are. Only `dev` has one; it is `undefined` in a static build.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `runtime`        | The config's runtime.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `theme`          | `light` or `dark`, following the Studio's color mode.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `path`           | Everything after `#/app/<id>/`, slashes included, with each segment percent-decoded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `navigate(path)` | Moves to another `path` within the app, adding a history entry. Each segment is percent-encoded in the hash, so `path` reads back the same after a reload.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Import only types from `@elastic/isomer-studio` in an app module. The Studio hands the page everything it needs as props.

The page stays mounted when `path`, the theme or the config changes. When the config changes, the Studio calls the new `load` and remounts the page only if the module's default export is a different component. Edits to the app module update it in place through React Fast Refresh, as long as the module exports only components. A module that exports anything else re-runs the config instead.

`load` runs only in the browser. Node imports the config for `check` and `build`, but never calls `load`, so code that must stay off the server belongs behind it.

### EUI

Apps render under the Studio's own `EuiProvider`. Use EUI components directly, and nest `EuiThemeProvider` to change the theme for part of the page. Never mount a second `EuiProvider`.

EUI's theme and Emotion's cache reach the app only when it imports the same copies the Studio does. When the config resolves `@elastic/eui`, `@elastic/eui-theme-borealis` or `@emotion/react`, the Studio loads the config's copy in place of its own, as it does React, so a project need not install the Studio beside it. That copy must be the Studio's version, and when the Studio is installed inside the project, the very copy the Studio resolves; `dev`, `build` and `check` stop when it is not, whether or not the config lists apps. Install the Studio's versions of EUI and its peers beside the config: `@elastic/eui`, `@elastic/eui-theme-borealis`, `@elastic/datemath`, `@emotion/react`, `@emotion/css` and `moment`.

Apps are not inside a shadow root, because EUI's popovers, flyouts, modals and toasts portal to `document.body`.

### CSS

| Form                        | Scope  | Notes                                                                                                                                                                                                         |
| --------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Emotion's `css`             | Scoped | Needs `@emotion/react` as the JSX import source: add `/** @jsxImportSource @emotion/react */` to the file, or set `jsxImportSource` in a `tsconfig.json` for the app's folder.                                |
| CSS Modules, `*.module.css` | Scoped | TypeScript needs a declaration such as `declare module '*.module.css' { const classes: Readonly<Record<string, string>>; export default classes; }`.                                                          |
| Plain `.css`                | Global | Scope its selectors under the app's root element. `url()`s to fonts (`woff2`, `woff`, `ttf`, `otf`, `eot`) and images (`png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`, `svg`, `ico`) resolve under any `--base`. |

In `dev`, a stylesheet loads when the app first opens. A static build bundles every stylesheet the config imports into `assets/app.css`, which loads with the page.

## Surfaces a runtime may lack

The Studio offers the surfaces `runtime.surfaces` has. A runtime without a frame has no `snapshot` surface, so it gets no Snapshot or PNG previews, a static build prerenders no PNGs, and `check` reports those checks as skipped.

## Image fonts

PNGs and PDFs are drawn by takumi in Node, which knows no fonts but its own. `imageFonts` names a module that default-exports the faces to draw with, as `FontLoader[]` from `@elastic/isomer-image-takumi`:

```ts
// studio/image_fonts.ts
export { slideFonts as default } from '../src/examples/fonts';
```

Node imports it the way it imports the config, the first time it draws, and the browser never does, so it may read font files from disk. `dev`, `build` and `check --png` all draw with it. Without it, PNGs fall back to takumi's built-in face and a PDF cannot draw text.

## How the config loads

The config runs in two places: in Node, for `check` and for the dev server's PNGs, and in the browser, bundled into the app.

**In Node**, `check` and `build` import the config with `tsx`, which compiles TypeScript and JSX as it loads and leaves resolution to Node. The config, its pack, React and the runtime all resolve from the config's own directory, so they come from the pack's `node_modules`. `tsx` applies the `tsconfig.json` nearest the config, so the pack's `jsx` setting holds in both ES module and CommonJS projects. Node cannot run ESM built for bundlers, which is what Isomer's own packages ship: an `import` that lands on such a build, a `.js` file in a package without `"type": "module"`, takes the package's CommonJS build instead.

`dev` loads the config through Vite's server-side module graph instead, with the same nearest-`tsconfig.json` JSX settings. Packages in `node_modules` load once through Node, except the SDK, the runtime and the Studio, whose ESM builds Vite compiles because Node cannot; an edit re-runs only the files that changed and the modules that import them.

`--loader none` skips both and imports the config with a plain `import()`. Use it for a JavaScript config, or to bring another loader through `NODE_OPTIONS=--import ...`. Node caches that import, so under `dev` the browser picks up edits but PNGs keep the config and pack as they were at startup; restart `dev` to refresh them.

**In the browser**, `build` bundles the config with esbuild and `dev` serves it through Vite. `react`, `react-dom` and their subpaths resolve as if imported from the config, so the Studio's own components, Emotion and the pack share one React, and each package's browser build is the one loaded.

**Run with `npx`**, the Studio sits in npm's cache rather than the pack's `node_modules`. Two rules make that work in Node, Vite and esbuild alike:

- `react`, `react-dom`, `@elastic/isomer-sdk` and `zod`, imported from outside the project, resolve from the project, so the runtime and the pack share them.
- `@elastic/isomer-runtime` and `@elastic/isomer-studio`, when the project does not have them, resolve from the Studio's install. A config can import both without installing either.

The Studio depends on the SDK and runtime at its own version rather than as peers, so a cached `npx @elastic/isomer-studio@next` upgrades all three together when `next` moves.

The project is the directory of the `package.json` nearest the config. In Node the rules cover `import` and `require`, which a `.ts` config in a project that is not `"type": "module"` loads through.

### Host file transforms

Pass `--setup ./studio-setup.mjs` to `dev`, `build`, or `check` when the config or a module it imports needs a host transform. Studio imports this JavaScript module in Node before loading the config. Its default export supplies `transforms`, keyed by file extension.

```js
export default {
  transforms: {
    '.text': ({ source }) => `export default ${JSON.stringify(source)};`,
  },
};
```

Each transform receives the absolute `path` and UTF-8 `source`. It returns ES module source as a string or `{ code, watchFiles }`, synchronously or asynchronously. List any extra inputs the transform reads in `watchFiles`, using absolute paths or paths relative to the transformed file. Vite reloads modules that depend on those inputs when they change. Restart `dev` after editing the setup module itself.

Extensions Vite or esbuild already load, such as `.js`, `.cjs`, `.json`, `.css`, `.svg` or `.txt`, cannot be transformed, and a setup that registers one stops with an error, since the two bundlers would give different values for it.

With setup enabled, server-side config modules in all three commands load through Vite's SSR module runner. Studio also applies the transforms to Vite's browser graph in `dev` and esbuild's browser bundle in `build`. Use static ES module imports for transformed files.

Modules left to native Node loading do not pass through the transforms. These include installed dependencies, which Vite externalizes, and `.cjs` files, which Studio loads with Node's `require` as the default loader does. List an installed package whose ESM sources import transformed files in the setup export's `transformPackages`. Vite then compiles it for the server and serves it to the browser without prebundling it:

```js
export default {
  transforms: { '.text': ({ source }) => `export default ${JSON.stringify(source)};` },
  transformPackages: ['@kbn/tinymath'],
};
```

A `.js` file that uses CommonJS loads as an ES module through Vite and fails. Rename it to `.cjs`, or leave out `--setup`. Studio does not combine `--setup` with `--loader none`.

## One React

The Studio, the pack and the runtime must use one copy of React, and it must be React 18, which EUI requires. Before loading the config, the Studio resolves `react` from the config, stops when it is not 18, then resolves `react` from the `@elastic/isomer-runtime` the config sees, and stops when they differ:

```text
The Studio config and @elastic/isomer-runtime resolve different copies of React:
  config:  /work/pack/node_modules/react
  runtime: /work/pack/node_modules/@elastic/isomer-runtime/node_modules/react
Install one React for both, for example by deduplicating your lockfile.
```
