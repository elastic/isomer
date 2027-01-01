# API reference

Everything `@elastic/isomer-runtime` exports from its entry point and its `./core`, `./html`, `./snapshot`, and `./testing` subpaths, plus what a host has to import from elsewhere.

## Functions

| Export                    | Signature                                                                                                                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createIsomerRuntime`     | `(options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme>) => IsomerRuntime<THostContext, TRenderContext, TTheme>` — with `frames`, the result's `surfaces.snapshot` is `SnapshotSurface`; without, `undefined`             |
| `createCoreIsomerRuntime` | `(options: CoreIsomerRuntimeOptions<THostContext, TRenderContext, TTheme, TSurfaces>) => CoreIsomerRuntime<THostContext, TRenderContext, TTheme, RegisteredSurfaces<TSurfaces>>` — from `./core`; see [The core entry](#the-core-entry) |
| `defineView`              | `(options: DefineViewOptions<THostContext, TInput, TNode>) => RegisteredView<…>` — defaults `description`; a Zod `input` types `build`                                                                                                  |

## `IsomerRuntimeOptions`

| Field               | Type                               | Notes                                                                                                                                                                                                                                                                                                                                          |
| ------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packs`             | `readonly PrimitivePack<TTheme>[]` | Required. At least one; additive within one theme bound.                                                                                                                                                                                                                                                                                       |
| `frames`            | `FrameMap<TTheme>`                 | Optional. Omit and `surfaces.snapshot` is `undefined`; an empty map throws `EMPTY_FRAMES`.                                                                                                                                                                                                                                                     |
| `defaultFrame`      | `string`                           | Required when `frames` has more than one entry.                                                                                                                                                                                                                                                                                                |
| `formats`           | `readonly string[]`                | Formats the host ships beyond the runtime's own, reported by `getCapabilities().formats`; a rasterizer's list, e.g. a takumi backend's `formats`.                                                                                                                                                                                              |
| `views`             | `readonly RegisteredView[]`        | Pre-registered on the runtime's view registry.                                                                                                                                                                                                                                                                                                 |
| `rendererOverrides` | `RuntimeRendererOverrides`         | Keyed by primitive `type`, then by surface.                                                                                                                                                                                                                                                                                                    |
| `styleAdapter`      | `HtmlStyleAdapter<…>`              | Replaces the packs' styling. Defaults to one Distillate adapter over every pack's `distillery`, or else the one pack adapter. Required when a pack adapter sits beside another pack's adapter or distillery, or when any pack declares `collectStyles` and no pack `styleAdapter` serves it, since the Distillate adapter never runs the hook. |
| `react`             | `ReactRenderDefaults`              | Defaults every `react` render takes unless its own options set them: `wrapper`.                                                                                                                                                                                                                                                                |
| `defaultAriaLabel`  | `string`                           | Fallback `aria-label` for `html` and for `react` with `wrapper`. Defaults to `'View'`.                                                                                                                                                                                                                                                         |
| `authoring`         | `RuntimeAuthoringOptions`          | Options for the authoring schema and declarations `getAuthoringContext` returns.                                                                                                                                                                                                                                                               |
| `inputBudget`       | `InputBudget`                      | Limits `checkInputBudget` applies in `parse`, `validate`, the `html`, `text`, `markdown`, `slack`, and `snapshot` surfaces, and `viewRegistry.request` input; `react` does not validate, so it is not checked. Each limit set replaces the packs' budget for that limit: the largest any pack declares, never below the SDK default.           |

`CreateIsomerRuntime` is the factory's overloaded signature: `frames` present types `surfaces.snapshot` as `SnapshotSurface`, `frames` absent types it `undefined`, and options not statically known get the union. `TRenderContext` is inferred from `styleAdapter` alone; a host that supplies none and loads a pack that narrows its context names all three type parameters positionally, as [Runtime](runtime.md#typing-the-render-context) shows.

## `IsomerRuntime`

| Member                   | Type                                                                      |
| ------------------------ | ------------------------------------------------------------------------- |
| `packs`                  | `readonly PrimitivePack<TTheme>[]` — post-override                        |
| `primitives`             | `readonly AnyPrimitiveDefinition[]`                                       |
| `enhancements`           | `readonly EnhancementDefinition[]` — every pack's enhancements, flattened |
| `surfaces`               | `RuntimeSurfaces<TRenderContext, TSnapshot>`                              |
| `viewRegistry`           | `ViewRegistry<THostContext, PrimitiveNode>`                               |
| `getAuthoringContext()`  | `RuntimeAuthoringContext`                                                 |
| `getCapabilities()`      | `HostCapabilities`                                                        |
| `validate(composition)`  | `CheckedValidationResult`                                                 |
| `parse(value)`           | `ParsedComposition`                                                       |
| `getCompositionSchema()` | `ZodObject`                                                               |
| `stampPackVersions(c)`   | `Composition` — `c` with `packVersions` for the packs its body uses       |

## The core entry

`@elastic/isomer-runtime/core` builds a runtime that never loads `react-dom/server`, for a host that validates, authors, or renders `react`, `text`, `markdown`, or `slack` alone: a React Native app, an edge worker, a Slack bot, or the browser half of a host whose server renders `html` or `snapshot`. `createCoreIsomerRuntime` is `createIsomerRuntime` without the `html` and `snapshot` surfaces, and the root entry's runtime is built on it.

- `CoreIsomerRuntimeOptions` is `IsomerRuntimeOptions` plus `surfaces`; `IsomerRuntimeOptions` extends it without `surfaces`.
- `CoreIsomerRuntime` has every `IsomerRuntime` member, with `surfaces` typed `CoreRuntimeSurfaces`, `{ react, text, markdown, slack }`, and what it registers. An `IsomerRuntime` is a `CoreIsomerRuntime`, and `RuntimeSurfaces` extends `CoreRuntimeSurfaces`.
- `getCapabilities()` reports only the surfaces it built, the registered ones after the core four.
- It refuses what `createIsomerRuntime` refuses, and checks `frames` and `defaultFrame` whether or not it registers `snapshotSurface`.

### Adding `html` and `snapshot`

`surfaces` takes `RuntimeSurfaceDefinition`s, each from an entry of its own that loads `react-dom/server`: `htmlSurface` from `@elastic/isomer-runtime/html` and `snapshotSurface` from `@elastic/isomer-runtime/snapshot`. Each becomes `surfaces[name]`, typed from the definition, so a host whose packages have one entry can wrap `createCoreIsomerRuntime` in one factory and let its server pass the surfaces it needs:

```ts
// One entry, safe in the browser.
import { createCoreIsomerRuntime } from '@elastic/isomer-runtime/core';
export const createHostRuntime = (options) =>
  createCoreIsomerRuntime({ ...hostDefaults, ...options });

// Server only.
import { htmlSurface } from '@elastic/isomer-runtime/html';
import { snapshotSurface } from '@elastic/isomer-runtime/snapshot';
const runtime = createHostRuntime({
  packs,
  frames,
  surfaces: [htmlSurface, snapshotSurface],
});
runtime.surfaces.snapshot.render(composition);
```

`snapshotSurface` without `frames` throws `EMPTY_FRAMES`, and a name registered twice, or one the core four already take, throws `DUPLICATE_SURFACE`. Each surface renders as the root runtime's does. `RuntimeSurfaceDefinition<TName, TSurface>` is a `SurfaceDefinition` plus `wraps?` and `create(host)`. Unless it is named for a built-in surface or `wraps` one, as `html` wraps `react`, nodes render on it by its `SurfaceDefinition` rules ([Adding a surface](surfaces.md#adding-a-surface)). `defineRuntimeSurface` returns a definition as written, keeping its `name` a literal. In `create(host)`, `host` is a `RuntimeSurfaceHost`: the runtime's dispatcher, validator, style adapter, enhancements, `defaultAriaLabel`, and frame resolver, or `undefined` without `frames`. `RegisteredSurfaces<TSurfaces>` maps a tuple of definitions to the `surfaces` entries they add. `./html` also exports `HtmlSurface`, `HtmlRenderOptions`, and `HtmlRenderResult`, and `./snapshot` the `snapshot` surface, option, and result types, under the root's names.

The entry also exports the authoring, view registry, and error names, `FrameMap`, `FrameResolver` and `NamedFrame`, and the `react`, `text`, `markdown`, and `slack` surface and option types, under the same names as the root; `HtmlStyleAdapter` is exported as a type for `styleAdapter`, which still styles the `react` surface's live context. `check:module-graph` fails when the built `./core` reaches `react-dom/server` or `@elastic/isomer-sdk/html`, and `check:pack-consumer` when the packed entry needs `react-dom` installed or loads it by `require` or `import()`. `react-dom` is an optional peer of the package: the root, `./html`, `./snapshot`, and `./testing` entries need it, and `./core` does not.

## Surfaces

Each exposes `render` and `renderNode`, plus a `validating` field stating its posture.

| Surface    | `render` returns       | `renderNode` returns   | `validating` | `renderNode` takes                                                                                                  |
| ---------- | ---------------------- | ---------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `react`    | `ReactNode`            | `ReactNode`            | `false`      | `ReactRenderNodeOptions`: `context`, `wrapper`, `enhancements`                                                      |
| `html`     | `HtmlRenderResult`     | `HtmlRenderResult`     | `true`       | `HtmlRenderOptions`                                                                                                 |
| `text`     | `string`               | `string`               | `true`       | `TextRenderNodeOptions`: `onValidationError`                                                                        |
| `markdown` | `string`               | `string`               | `true`       | `MarkdownRenderNodeOptions`: `baseUrl`, `onValidationError`                                                         |
| `slack`    | `SlackRenderResult`    | `SlackRenderResult`    | `true`       | `SlackRenderNodeOptions`: `text`, `collectAssets`, `baseUrl`, `nativeBlocks`, `nativeFallback`, `onValidationError` |
| `snapshot` | `SnapshotRenderResult` | `SnapshotRenderResult` | `true`       | `SnapshotRenderNodeOptions`: `frame`, `theme`, `anchors`, `onValidationError`                                       |

`react.createLiveRenderContext(root)`, present when the runtime's style adapter has `createLiveRenderContext`, returns that adapter's live context for a document or shadow root, for a render into it to pass as `context`. Each surface's type is exported under its own name: `ReactSurface`, `HtmlSurface`, `TextSurface`, `MarkdownSurface`, `SlackSurface`, `SnapshotSurface`; `RuntimeSurfaces` is the record of all six. `render` takes its surface's options type below. `SnapshotRenderResult` is a `SnapshotPage`, `{ element, html }`, plus `{ css, width, height, heightMode, warnings }`: `html` is `element`'s static markup, rendered in the same call. `heightMode` is the SDK's `FrameSizing`, `content` when the frame sizes to content and no `height` was given, so `height` is an estimate a backend measures past. `warnings` is a `SnapshotHeightWarning[]` (`{ path, message }`): nodes this render measured as 0 because they declare no `metrics.snapshotHeight`, empty when the frame never calls `estimateSnapshotHeight`, when `height` is given, or when the frame sizes to content. The `snapshot` surface additionally exposes `renderPages(compositions, options?)`, which lays several compositions out as one document and returns `SnapshotPagesResult`, `{ pages, css, width, height, heightMode, warnings }`: one `SnapshotPage` per composition against one stylesheet, every page the tallest estimate unless `height` is given, and the first composition's `theme` unless `theme` is given. Paged `warnings` prefix each path with `pages[n].`.

### Options types

| Type                        | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ReactRenderOptions`        | `context`, `heading`, `wrapper: boolean \| CompositionWrapperOptions`, `enhancements: readonly string[] \| true` (ids, or every one, resolved against the packs' enhancements as on `html`); `ReactRenderArgs` is the tuple form, optional only when `context` is. In the browser, fields `context` leaves out come from the style adapter's `createLiveRenderContext(document)`, and an absent `wrapper` from the runtime's `react` defaults     |
| `ReactRenderNodeOptions`    | `ReactRenderOptions` without `heading`                                                                                                                                                                                                                                                                                                                                                                                                            |
| `HtmlRenderOptions`         | `theme`, `scheme: 'light' \| 'dark'` (resolves `light-dark(…)` in the stylesheet; the `snapshot` surface sets it), `minify`, `fluid`, `framed`, `heading`, `width` (the width the host lays the content out in, which each node is told), `css: 'inline' \| 'separate'`, `scripts: 'embedded' \| 'host'`, `enhancements: readonly string[] \| true` (ids, or every one), `anchors: boolean` (node anchors; `true` for tests), `onValidationError` |
| `TextRenderOptions`         | `heading`, `onValidationError`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `TextRenderNodeOptions`     | `onValidationError`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `MarkdownRenderOptions`     | `heading`, `baseUrl` (the host's absolute `http(s)` base, handed to each renderer as `env.baseUrl`), `onValidationError`                                                                                                                                                                                                                                                                                                                          |
| `MarkdownRenderNodeOptions` | `MarkdownRenderOptions` without `heading`                                                                                                                                                                                                                                                                                                                                                                                                         |
| `SlackRenderOptions`        | `heading`, `text`, `collectAssets`, `baseUrl`, `nativeBlocks`, `nativeFallback`, `onValidationError`                                                                                                                                                                                                                                                                                                                                              |
| `SlackRenderNodeOptions`    | `SlackRenderOptions` without `heading`                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SnapshotRenderOptions`     | `frame`, `width`, `height`, `theme`, `anchors: boolean` (node anchors, e.g. for `checkLayout`), `onValidationError`                                                                                                                                                                                                                                                                                                                               |

On `html`, `onValidationError` is `'collect' | 'throw'` and defaults to `'collect'`, which reports on `validationErrors`. On `text`, `markdown`, `slack`, and `snapshot`, whose results have nowhere to carry findings, it is `'ignore' | 'throw'` and defaults to `'throw'`; `'ignore'` renders past the findings and discards them. The exported `SurfaceValidationErrorMode` names this union. An unknown mode on these four surfaces throws `IsomerError` with code `INVALID_VALIDATION_ERROR_MODE`. Each validating surface's `renderNode` validates the node as a one-node view and takes the same default as its `render`. Input [refused before parsing](../sdk/composition.md#the-input-budget) or rejected by the schema throws on every surface in any mode; `'collect'` and `'ignore'` apply only to the semantic findings on a composition the schema accepts.

### Result types

| Type                      | Shape                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HtmlRenderResult`        | `{ html, css, js, body, measurement, validationErrors }`                                                                                                                                                  |
| `SlackRenderResult`       | `{ text, blocks, assets, withoutNativeBlocks? }`                                                                                                                                                          |
| `ValidationResult`        | `{ valid, errors, warnings }` — each error is a `ValidationError`, `{ path, message, nodeType?, code? }`, where `code` (`INPUT_OVER_BUDGET` or `INPUT_NOT_PLAIN_DATA`) marks input refused before parsing |
| `CheckedValidationResult` | `ValidationResult` plus `composition`, the plain copy validation checked, which validating surfaces render; `undefined` when refused before parsing or by the schema                                      |
| `ParsedComposition`       | `{ valid, errors, composition? }`                                                                                                                                                                         |

Three results carry a `composition`, each with its own rule:

| Result                    | `composition`                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ParsedComposition`       | The parsed document, present only when `valid`                                                                                 |
| `CheckedValidationResult` | The checked copy, present when only a semantic check failed; `undefined` when the input budget or the schema refused the input |
| `ViewResponse`            | The checked copy, or the built value, unchecked, when the input budget or the schema refused it; always present                |

## View registry

| Member                         | Type                                                          |
| ------------------------------ | ------------------------------------------------------------- |
| `register(view)`               | `void` — throws on a duplicate id                             |
| `list()`                       | `RegisteredViewSummary[]`                                     |
| `get(id)`                      | `RegisteredViewSummary \| undefined`                          |
| `request(id, context, input?)` | `Promise<ViewResponse>` — `{ view, composition, validation }` |

`RegisteredView` is `{ id, title, description, answers, input?, examples?, build }`, where `build({ context, input })` returns the composition. `DefineViewOptions` is the same with `description` optional. `RegisteredViewSummary` is `{ id, title, description, answers, inputSchema?, examples? }`. `ViewExample` is `{ name, group?, input }`, one of a view's [examples](view-registry.md#examples). `ViewBuildArgs` is `build`'s argument, `ViewInput` is `Record<string, unknown>`, `build`'s input type unless a Zod `input` schema infers one, and `ViewResponse` is what `request` resolves to.

## Types exported from this package

| Concern       | Names                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime       | `CreateIsomerRuntime`, `IsomerRuntime`, `IsomerRuntimeOptions`, `RuntimeSurfaces`, `FrameMap`, `FrameResolver`, `NamedFrame`, `RuntimeRendererOverrides`; from `./core`, `CoreIsomerRuntime`, `CoreIsomerRuntimeOptions`, `CoreRuntimeSurfaces`, `RuntimeSurfaceDefinition`, `RuntimeSurfaceHost`, `RegisteredSurfaces`, `defineRuntimeSurface`; `htmlSurface` from `./html` and `snapshotSurface` from `./snapshot` |
| Authoring     | `RuntimeAuthoringContext`, `RuntimeAuthoringOptions`, `PrimitiveDescriptions`, `PropDescriptor`, `HostCapabilities`, `SurfaceSupport`, `JsonSchema`                                                                                                                                                                                                                                                                  |
| View registry | `ViewRegistry`, `RegisteredView`, `RegisteredViewSummary`, `DefineViewOptions`, `ViewBuildArgs`, `ViewExample`, `ViewInput`, `ViewResponse`, `RegisteredViewInputError`, `isRegisteredViewInputError`                                                                                                                                                                                                                |
| Surfaces      | `ReactSurface`, `HtmlSurface`, `TextSurface`, `MarkdownSurface`, `SlackSurface`, `SnapshotSurface`                                                                                                                                                                                                                                                                                                                   |
| Options       | `ReactRenderOptions`, `ReactRenderNodeOptions`, `ReactRenderArgs`, `ReactRenderDefaults`, `HtmlRenderOptions`, `HtmlStyleAdapter`, `TextRenderOptions`, `TextRenderNodeOptions`, `MarkdownRenderOptions`, `MarkdownRenderNodeOptions`, `SlackRenderOptions`, `SlackRenderNodeOptions`, `SnapshotRenderOptions`, `SnapshotRenderNodeOptions`                                                                          |
| Results       | `HtmlRenderResult`, `SlackRenderResult`, `SnapshotPage`, `SnapshotRenderResult`, `SnapshotPagesResult`, `SnapshotHeightWarning`                                                                                                                                                                                                                                                                                      |
| Errors        | `IsomerError`, `IsomerErrorCode`, `ISOMER_ERROR_CODES`, `CompositionValidationError`, `isIsomerError`, `isCompositionValidationError`                                                                                                                                                                                                                                                                                |

`src/api_reference.test.ts` fails when a name exported from `src/index.ts`, `src/core.ts`, `src/html.ts`, or `src/snapshot.ts` is missing from this page.

`IsomerError` and `CompositionValidationError` are deliberate pass-throughs of the SDK catch contract: a host catching a runtime construction failure or a validating surface's refusal should not need a second dependency just to name `code`. Neither is identified by `instanceof`: `isIsomerError` checks `name` and `code`, and `isCompositionValidationError` `name`, `code`, and `errors`. `isRegisteredViewInputError` does the same for `RegisteredViewInputError`, checking `name`, `code`, `viewId`, and `errors`.

## Import from the SDK

`PrimitiveNode`, `Composition`, `CheckedValidationResult`, `ValidationResult`, `ValidationWarning`, `warningsForSurface`, `definePrimitive`, `describeCapabilities`, `PrimitivePack`, `Frame`.

## Errors

| Thrown                       | By                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Carries                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `IsomerError`                | `createIsomerRuntime` and `createCoreIsomerRuntime` (`EMPTY_PACKS`, `DUPLICATE_PACK_ID`, `DUPLICATE_PRIMITIVE_TYPE`, `DUPLICATE_ENHANCEMENT`, `UNKNOWN_PRIMITIVE_TYPE`, `UNKNOWN_SURFACE`, `EMPTY_FRAMES`, `UNKNOWN_FRAME`, `AMBIGUOUS_FRAME`, `MISSING_STYLE_ADAPTER`, `AMBIGUOUS_STYLE_ADAPTER`, `INCOMPATIBLE_STYLE_COLLECTOR`, and on the core runtime `DUPLICATE_SURFACE` and `INVALID_SURFACE_NAME`; see [Runtime](runtime.md#what-it-refuses-and-when)), `viewRegistry.register` on a repeated id (`DUPLICATE_VIEW`) or a repeated example name (`DUPLICATE_VIEW_EXAMPLE`), `viewRegistry.request` on an unknown id (`UNKNOWN_VIEW`), `getAuthoringContext().schemaForTypes` or `describePrimitives` on an unknown type (`UNKNOWN_PRIMITIVE_TYPE`), or the `snapshot` surface on an unknown frame name (`UNKNOWN_FRAME`), a body the frame rejects (`INVALID_FRAME_BODY`), or `renderPages` on an empty list (`EMPTY_PAGES`), or `render` or `renderNode` on `text`, `markdown`, `slack`, or `snapshot`, or `snapshot`'s `renderPages`, when `onValidationError` is not `'ignore'` or `'throw'` (`INVALID_VALIDATION_ERROR_MODE`) | `code` and a message naming the offender                                                       |
| `RegisteredViewInputError`   | `viewRegistry.request`, on input refused before parsing or invalid against the view's schema, and `viewRegistry.register`, on such an example                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `code` (`VIEW_INPUT_INVALID`), `viewId`, `errors` (`{ path, message, nodeType?, code? }` each) |
| `CompositionValidationError` | `render` and `renderNode` on `text`, `markdown`, `slack`, and `snapshot` by default; on `html` with `onValidationError: 'throw'`; on every validating surface on input refused before parsing or by the schema                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `code` (`COMPOSITION_INVALID`), `errors`                                                       |

## Testing

The `./testing` subpath exports `createRuntimeConformanceHarness(runtime, overrides?)`, which returns the SDK's `PrimitiveConformanceHarness` for an `IsomerRuntime`, so a pack's conformance test needs no hand-written bindings. It derives every member the runtime can answer: validation, the `react`, `html`, `text`, `markdown`, and `slack` surfaces (per-node renders render past semantic findings rather than throw, collecting them on `html` and ignoring them elsewhere, and throw on a node the schema rejects), `anchorWalk` over the runtime's primitives, and `wrapComposition` titled `CONFORMANCE_FIXTURE_TITLE`. `renderSnapshotNode` and `renderSnapshotComposition` are present only when the runtime has a frame. `renderHtml` forwards `css` and `anchors`, not `names`, which no HTML option carries. `overrides` is a `Partial<PrimitiveConformanceHarness>` that replaces derived members and supplies what a runtime cannot know: `nestForeignChild`, `sizesFromNodeHeights`, `estimateSnapshotHeight`, `assertVarRefsHaveDeclarations`, or a `wrapComposition` that puts the node in the pack's frame.

```ts
const harness = createRuntimeConformanceHarness(
  createIsomerRuntime({ packs: [pack] })
);

it('passes inventory conformance', () =>
  runPrimitiveInventoryConformance(primitives));
it.each(primitiveConformanceRows(primitives))(
  '$type #$exampleIndex: $name',
  (row) => row.run(row, harness)
);
```

The anchor case asserts every node renders an anchor, so a pack's `react` renderers spread `nodeAnchor` before it passes.

## Renamed in 0.8

| 0.7 | 0.8 |
| --- | --- |
| `HTMLRenderOptions`, `HTMLRenderResult`, `HTMLStyleAdapter` | `HtmlRenderOptions`, `HtmlRenderResult`, `HtmlStyleAdapter` |
| `getAuthoringContext().schemaFor(types)` | `getAuthoringContext().schemaForTypes(types)` |
| `onValidationError: 'collect'` on `text`, `markdown`, `slack`, and `snapshot` | `onValidationError: 'ignore'` |

[Migrating from 0.7](../sdk/migrating-0.8.md) covers each in full.

## Where the code is

| Concern                                                                                  | File                                                            |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Core factory, options, pack admission, every surface but `html` and `snapshot`           | `src/assemble/core_runtime.ts`                                  |
| Factory over the core: `html`, `snapshot`                                                | `src/assemble/runtime.ts`                                       |
| Frame resolution, shared by both factories                                               | `src/assemble/frames.ts`                                        |
| Surface definitions a core runtime registers                                             | `src/assemble/surface_definition.ts`                            |
| Renderer overrides and their checks                                                      | `src/assemble/overrides.ts`                                     |
| Authoring context                                                                        | `src/assemble/authoring.ts`                                     |
| Surfaces, one file each behind a barrel                                                  | `src/surfaces/`                                                 |
| View registry, `defineView`, input error                                                 | `src/registry/view_registry.ts`                                 |
| Public entry points                                                                      | `src/index.ts`, `src/core.ts`, `src/html.ts`, `src/snapshot.ts` |
| Conformance harness factory (`./testing`)                                                | `src/testing/conformance_harness.ts`                            |
| Style-adapter composition                                                                | `src/assemble/style_adapter.ts`                                 |
| Coverage of this page against the entry point                                            | `src/api_reference.test.ts`                                     |
| Composition and render behaviour, one file per concern over shared `runtime.fixtures.ts` | `src/assemble/runtime_*.test.ts`                                |
| Registry behaviour                                                                       | `src/registry/view_registry.test.ts`                            |
