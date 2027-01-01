# Migrating from 0.4 to 0.5

0.5.0 prunes `@elastic/isomer-sdk`'s public API to what a pack or a host calls, and changes where the build lives. Most removed names were internal plumbing: the function that takes or returns one is still exported, so a TypeScript utility type over it replaces an import. Where the 0.4 type took type arguments, pass them to the function with an instantiation expression (TypeScript 4.7 or later), as in `typeof renderHTMLWithDispatcher<MyNode>`; without them the recipe falls back to `PrimitiveNode` and the default context, and a callback typed for your own node no longer fits. A 0.4 `Composition` stays valid, and apart from [Output that changes](#output-that-changes), nothing below changes a primitive's schema or rendered output.

From 0.8, an entry exports every type a public signature names, so each removed type below that one names is importable again, from the entry its row names, and its recipe still compiles. That covers the options and result types, `BodyNodeBase`, `LayoutRect`, `ThemeTokenPath`, `OptionalSurface`, `HTMLEnhancementScope`, `ReactContentDispatcher`, `AuthorComponent`, `PrimitiveComponentMap`, `SlackLinkOptions`, `SlackHeaderLevel`, `SlackContainerChildBlock`, and the rich text and raw element types; the individual block interfaces stay unexported ([API reference](api.md)).

## The build

- **`dist/` is now `lib/`.** ESM for bundlers is under `lib/esm`, reached through the `module` and `import` export conditions; CommonJS is under `lib/cjs`, and Node loads it for both `require` and `import` through the `node` condition, which `module` sits ahead of. Declarations sit beside the CommonJS. Import the entries (`@elastic/isomer-sdk`, `@elastic/isomer-sdk/html`, and so on); a deep import into `dist/` no longer resolves. An esbuild build for Node that states its own `conditions` adds `module` to keep the ESM; see [Package facts](index.md#package-facts).
- **New `./schema` entry.** It holds what a pack's schemas need and reaches zod alone, so a schema module loads where React and a DOM cannot: `z`, `requiredString`, `unresolvedBodyNodeSchema`, `assetUrl`, `navigationHref`, `ASSET_URL_RULE`, `NAVIGATION_HREF_RULE`, and the types `PrimitiveNode`, `ActionEventRef`, `PrimitiveCatalogEntry`, and `PrimitiveExample`. The root entry still exports all of them.
- **`@elastic/isomer-studio` depends on the SDK and runtime** at its own version instead of peering them. A pack that installed either only to satisfy the Studio's peers can drop it; the Studio still resolves the SDK from the project when the project has it ([How the config loads](../studio/config.md#how-the-config-loads)).

## Removed from the root entry

| 0.4 name | In 0.5 |
| --- | --- |
| `BODY_NODE_SURFACES` | `SURFACE_NAMES`; it was a deprecated alias |
| `ALL_NAMED_COLORS` | `namedColorSchema.options` |
| `NamedColorPalette` | Dropped. Write `Partial<Record<NamedColor, string>>` |
| `STRUCTURED_VALUE_FORMATS` | Dropped as internal; the `StructuredValueFormat` type stays |
| `isStructuredValue` | Dropped as internal. Test `typeof value === 'object'`, or parse with `structuredValueSchema` |
| `rawDisplayValue` | Dropped. A `DisplayValue` is a string or a `StructuredValue`; read `.raw` from the object form |
| `renderThemeSchema` | Dropped as internal; the `RenderTheme` type stays |
| `BodyNodeBase` | `Pick<PrimitiveNode, 'id' \| 'surfaces'>` |
| `NormalizedPrimitiveExample<MyNode>` | `ReturnType<typeof primitiveExamples<typeof myPrimitive>>[number]`, whose `node` is that primitive's node type; or write `{ name?: string; description?: string; node: MyNode }` |
| `OPTIONAL_SURFACES`, `OptionalSurface` | Dropped as internal. Slack is the only optional surface; a pack declares it in `surfaces` |
| `ThemeTokenPath` | Dropped; it was `string` |
| `CapabilitySources` | `Parameters<typeof describeCapabilities>[1]` |
| `ComposedPacks` | `ReturnType<typeof composePacks>` |
| `PackStyleAdapter` | `NonNullable<PrimitivePackInput['styleAdapter']>`. A pack styled with Distillate declares `distillery` instead ([Style adapters](rendering.md#style-adapters)) |
| `FormatDisplayValueOptions` | `NonNullable<Parameters<typeof formatDisplayValue>[1]>` |
| `LayoutRect` | `LayoutBox` extends it; use `Pick<LayoutBox, 'x' \| 'y' \| 'width' \| 'height'>` |
| `PayloadMeasurement` | `HTMLRenderResult['measurement']`, from `./html` |
| `PrimitiveDispatcherOptions` | `NonNullable<Parameters<typeof createPrimitiveDispatcher>[1]>` |
| `CompositionSchemaOptions` | Dropped as internal: it configured `buildCompositionSchema`, which no entry exports. `getCompositionSchemaForDefinitions` builds the schema |
| `CompositionValidatorOptions` | `NonNullable<Parameters<typeof createCompositionValidator>[1]>` |
| `UrlSchemaOptions` | `NonNullable<Parameters<typeof assetUrl>[0]>` |

## Removed from `./html` and `./react`

| 0.4 name | In 0.5 |
| --- | --- |
| `HTMLDispatcherRenderOptions<MyNode, MyCollector, MyContext>` | `Parameters<typeof renderHTMLWithDispatcher<MyNode, MyCollector, MyContext>>[1]`; the collector and context default as before |
| `HTMLEnhancementScope` | Dropped as internal. An adapter's `collectViewStyles` and `getScriptText` still receive it; read it as `Parameters<NonNullable<HTMLStyleAdapter['getScriptText']>>[2]` |
| `ReactContentDispatcher<MyNode, MyContext>` (both entries) | `Parameters<typeof renderCompositionContent<MyNode, MyContext>>[1]`. Any object with `renderReact`, such as a `PrimitiveDispatcher`, satisfies it |
| `ReactContentOptions` (both entries) | `NonNullable<Parameters<typeof renderCompositionContent>[3]>` |

## Removed from `./slack`

The individual Block Kit types are no longer exported. `SlackBlock`, the union every `slack` renderer returns, stays, with `SlackRichTextBlockElement`, `SlackRichTextInline`, `SlackRichTextSection`, `SlackRichTextText`, `SlackTableCell`, and `SlackTagColor`. Narrow the union by its `type`:

```ts
import type { SlackBlock } from '@elastic/isomer-sdk/slack';

type SlackSectionBlock = Extract<SlackBlock, { type: 'section' }>;
type SlackSectionAccessory = NonNullable<SlackSectionBlock['accessory']>;
```

That covers `SlackActionsBlock`, `SlackContainerBlock`, `SlackContextBlock`, `SlackDividerBlock`, `SlackHeaderBlock`, `SlackImageBlock`, `SlackRichTextBlock`, `SlackSectionBlock`, `SlackTableBlock`, and `SlackVideoBlock`; their element and object types (`SlackActionElement`, `SlackButtonElement`, `SlackCheckboxesElement`, `SlackContainerChildBlock`, `SlackFileReference`, `SlackHeaderLevel`, `SlackImageElement`, `SlackMrkdwnTextObject`, `SlackMultiStaticSelectElement`, `SlackOptionGroup`, `SlackOptionObject`, `SlackOverflowElement`, `SlackPlainTextObject`, `SlackRadioButtonsElement`, `SlackRawTextElement`, `SlackRichTextLink`, `SlackRichTextList`, `SlackRichTextPreformatted`, `SlackRichTextQuote`, `SlackRichTextStyle`, `SlackRichTextTag`, `SlackSectionAccessory`, `SlackStaticSelectElement`, `SlackTableColumnSetting`, `SlackTextObject`) are indexed from those the same way.

From 0.6, `SlackBlockOf<'section'>` and `SlackElementOf<'button'>` name a block or element by its `type` without the `Extract`.

| 0.4 name | In 0.5 |
| --- | --- |
| `SlackLinkOptions` | `Pick<SlackEnvelopeOptions, 'baseUrl'>`; `SlackEnvelopeOptions` still extends it |
| `createSlackAssetCollector` | Dropped as internal. `renderSlackEnvelope` makes the collector and returns its requests as `SlackEnvelopeResult.assets` |
| `isSlackReachableImageUrl` | Dropped as internal; the envelope applies it to every image |
| `strike` | Dropped. Write `` `~${escapeMrkdwn(text)}~` `` |

## Removed from `./markdown`

| 0.4 name | In 0.5 |
| --- | --- |
| `SplitAuthoredMarkdownOptions` | `NonNullable<Parameters<typeof splitAuthoredMarkdown>[1]>` |

## Removed from `./author`

| 0.4 name | In 0.5 |
| --- | --- |
| `AuthoredSpec` | `ReturnType<typeof readAuthoredSpec>` |
| `AuthoredChildField` | `AuthoredSpec['children'][number]`, with `AuthoredSpec` as above |
| `AuthoredTextField` | `AuthoredSpec['text'][number]` |
| `AuthoredNodesField` | `NonNullable<AuthoredSpec['nodes']>[number]` |
| `AuthorComponent`, `PrimitiveComponentMap` | Dropped as internal. Each component is a property of the `JsxShim` that `buildJsxShim` returns, such as `JsxShim['Composition']` |
| `AUTHORING_PROFILE_IDS` | Dropped. The `AuthoringProfileId` type stays: `'general' \| 'registered-view-router' \| 'compose-from-primitives'` |

## Removed from `./testing`

| 0.4 name | In 0.5 |
| --- | --- |
| `PrimitiveConformanceCase` | `Pick<Row, 'name' \| 'run'>`, where `Row` is `ReturnType<typeof primitiveConformanceRows>[number]`, a case and an example in one |
| `PrimitiveConformanceExample` | `Parameters<Row['run']>[0]`, the example a case's `run` receives |
| `PackRegistrationOptions` | `Parameters<typeof assertPackRegistrationComplete>[0]` |

## The runtime

- **`getAuthoringContext()` is shared and read-only.** It returns the same `schema`, `bodySchema`, `declarations`, `primitives`, and `groups` on every call, and `RuntimeAuthoringContext` types them `readonly`; `primitives` and `groups` are readonly arrays. A host that edits the schema in place, or assigns either array to a mutable type, copies first: `structuredClone(schema)`, `[...primitives]` ([Authoring context](../runtime/authoring-context.md)).

## Validation

- **A schema failure throws, even when collecting.** `compositionToRender` throws `CompositionValidationError` for input the schema rejects as it already did for input [refused before parsing](composition.md#the-input-budget), so `html` with its default `onValidationError: 'collect'`, `renderPng`, and `renderPdf` throw instead of drawing what failed to parse. Only semantic findings are still collected and drawn. `CheckedValidationResult.composition` is `undefined` for a schema failure. A host that showed an invalid document's partial render catches the error and shows its `errors` instead ([Rendering](rendering.md), [Runtime API](../runtime/api.md)).
- **Error messages list at most 20 findings.** The `message` of `CompositionValidationError` and of the runtime's `RegisteredViewInputError` prints the first `MAX_REPORTED_ERRORS` (20) findings, then `…and N more errors`; `errors` still holds every finding ([Validation](composition.md)).

## Styling, Slack assets, and frames

- **`ownsHandle` is gone; a pack declares a `distillery`.** `PackStyleAdapter.ownsHandle` and `HTMLStyleAdapter.ownsHandle` no longer exist, and the runtime no longer routes a style handle by asking each adapter. A pack styled with Distillate declares `definePrimitivePack({ distillery })`, and the runtime builds one adapter for every such pack with `createDistillateStyleAdapter`, which routes each handle to the distillery whose registry owns it ([Style adapters](rendering.md#style-adapters)). Delete the `styleAdapter` and its `ownsHandle`. Two sources that each declare a `styleAdapter` no longer combine: pass one `styleAdapter` to `createIsomerRuntime` to replace them.
- **`assetPrefix` is removed.** `SlackRenderNodeOptions`, `SlackRenderOptions`, and `SlackEnvelopeOptions` no longer take it, nor the asset collector its `prefix`. Every Slack asset ref is `asset-N`, numbered from `0` in allocation order, so a host that matched its own prefix (`chart-0`) matches `asset-` instead; the refs are in `SlackEnvelopeResult.assets`.
- **A frame dispatcher draws with `renderSnapshotNode`.** `FrameDispatcher.renderSnapshot(node, key)` is `renderSnapshotNode(node, key)`. A frame, harness, or test stub that implements `FrameDispatcher` renames the method ([Frame](frame.md#the-two-halves-of-drawing)).

## Requirements

- **`@elastic/charts` 74.** `@elastic/isomer-charts-elastic` peers `@elastic/charts` `^74.0.0`; a host on the `@next` snapshots' `^73.5.0` peer upgrades `@elastic/charts` first ([Elastic Charts engine](../charts-elastic/index.md)).
- **Node 22.13.0 or later** for `@elastic/isomer-image-takumi`, `@elastic/isomer-primitives-charts`, and `@elastic/isomer-charts-elastic`; each declares it in `engines`.

## Output that changes

A host whose tests pin rendered output sees these diffs.

- **Markdown in React.** `renderMarkdownContent` renders GFM footnotes: a reference is a superscript link numbered by first reference, and the definitions it cites follow the content in a `section.footnotes` list, each with links back to its references. A definition nothing cites is left out, and a reference with no definition prints as its `[^label]`. Each table row takes the header's width: a short row gains empty cells and a long one loses those past it, though a table whose header width times its row count passes 16,384 cells keeps its short rows as authored. Footnote ids carry a React `useId` prefix, whose form differs between React 18 and 19. The function returns a component element rather than a fragment. The Markdown and Slack surfaces still print footnotes as written ([Dispatch](dispatch.md#slack-three-behaviours-the-other-surfaces-do-not-have)).
- **Slack links with quotes or spaces.** A URL with a raw space or `"` after the host, or a raw `'` in the query, links percent-encoded instead of printing its label alone: `https://k.example/d?_a=(esql:'FROM')` links as `https://k.example/d?_a=(esql:%27FROM%27)`. React, HTML, and Markdown keep the URL as authored ([Quotes and spaces on Slack](url-trust.md#quotes-and-spaces-on-slack)).
- **Empty Slack table cells.** A `raw_text` cell with empty text, which Slack rejects, shows `—` in a table the envelope keeps, counted toward `tableCellCharsPerMessage`. `markdownContentToSlackBlocks` fills its tables the same way. A table the envelope prints as rich text leaves a blank heading blank. `slackLimitProblems` reports an empty `raw_text` cell ([How Slack output is fitted](slack.md#how-slack-output-is-fitted)).
- **Minified HTML keeps word gaps.** Whitespace between tags that spans a line break minifies to one space instead of nothing, so text split across lines in a template no longer runs together. Pass `minify: false` for the markup as written.
- **Markdown at the size limit.** Source that sanitizing escapes past 16,384 UTF-16 code units, 2,048 delimiters, or 256 characters of container prefix renders as inert text, as source that long as written already did ([URL trust](url-trust.md)).
- **React renders in the browser.** The runtime's `react` surface takes the `context` fields a render leaves out from the style adapter's `createLiveRenderContext(document)`, so class names resolve and their CSS goes to one `<style>` in the document head. Fields a render passes still win. A server render gets only its own `context`, so a host that hydrates server-rendered React passes a `context` on both sides that sets at least `resolveClassName`. Outside production, a render that resolves class names without `wrapper` warns once per runtime ([Styled with no setup](../runtime/surfaces.md#styled-with-no-setup)).
- **JSX whitespace.** Text that is only ASCII whitespace, such as the space JSX keeps in `<A /> <B />`, is ignored where elements are expected instead of throwing `EXPECTED_JSX_ELEMENT`. `textFromChildren` collapses and trims ASCII whitespace only, so a non-breaking or other Unicode space in a text child stays ([JSX](authoring.md#jsx)).
- **Charts pack and engine, since the `@next` snapshots.** 0.5.0 is the first stable release of `@elastic/isomer-primitives-charts` and `@elastic/isomer-charts-elastic`, so these changes matter only to a host that built on their `0.4.1-main` snapshots. Drawings follow Kibana more closely ([charts pack](../primitives/charts/index.md), [Elastic Charts engine](../charts-elastic/index.md)):
  - An `xyChart` Scene states legend statistics only on a `temporal` or `linear` x axis, computed as Elastic Charts computes them: `count` skips missing values, and `variance` and `standard_deviation` divide by n − 1. The engine does not draw them yet ([Legend statistics](../primitives/charts/xy-chart.md#legend-statistics)).
  - `last_value` and `current_and_last_value` read a series' last row at the chart's last x position, as `first_value` reads its first row at the first.
  - An `xyChart` refuses input the snapshots accepted: more than 100 layers, a `y` column listed twice in one layer, a `legend.statistics` entry listed twice, data layers that draw more than twice the values `data` holds, and stacked layers on one axis with different `stack` modes ([`xyChart`](../primitives/charts/xy-chart.md)).
  - Every stacked series on an axis stacks together, as Lens stacks them, so a Scene series' `stack.group` is its axis, `'y'` or `'y2'`.
  - A `metric` trend has a `breakdown` exactly when the metric has one, as Lens links them ([`metric`](../primitives/charts/metric.md)).
  - A point annotation with no `line` resolves to a 1 px `solid` line, the engine draws Kibana's outlined triangle for one with no `icon`, and its tooltip names it by its `label`.
  - A `metric` with a `bar` or `trend` colors the bar or trend, not the tile; `value.applyColorTo` applies only to a tile with neither ([`metric`](../primitives/charts/metric.md)).
  - A `dataTable` column without `width` keeps at least 100 px, and a table whose every column sets a width is exactly their sum wide instead of filling its box ([`dataTable`](../primitives/charts/data-table.md)).
  - The engine fits a percentage-stacked area's missing values to zero instead of drawing a gap.
  - The engine draws annotation and reference-line markers: glyphs, text, and the room they take.
  - The engine groups point annotations per x bucket into one marker with a count badge.
  - The `./scene` and root entries export `bucketWidth`, an x axis's bucket width as the resolver measures it, for an engine that draws partial buckets.

## What arrived

- **Root.** `FrameSizing` (`Frame.sizing`: `fixed` or `content`), `FrameEstimateViewport`, and `SnapshotHeightOptions` for content-sized snapshot frames ([Frame](frame.md)). `PackInputBudget`, the limits a pack declares in `inputBudget`. `PackDistillery`, `DistilleryCollector`, and `DistilleryHandle` for a pack styled with Distillate, each generic over the handle type. `StyledRenderContext<THandle>` types `resolveClassName` by the styling engine's handle, so an adapter or live context written for Distillate drops its `as unknown as StyleHandle[]` cast; the parameter defaults to `StyleHandle`, so existing code compiles unchanged. `layoutWidthOf`, `withLayoutWidth`, `contextWith`, and `styleScopeOf` for the width a node is laid out in and the context a container hands a child. The Studio config's types, as types only: `StudioConfig`, `StudioApp`, and `StudioAppProps`, generic over the runtime with `StudioConfigRuntime` by default, and `StudioCompose`, `StudioTheme`, `StudioAppPage`, `StudioAppSurface`, `StudioPreviewProps`, `StudioSurfaceProps`, `PreviewZoom`, and `RenderPdf`, so a config type-checks with only the SDK installed when the Studio runs through `npx` ([Typing the config](../studio/config.md#typing-the-config)). Pack versions: `definePrimitivePack({ version })` takes a positive integer, `1` by default, and throws `INVALID_PACK_VERSION` on anything else; `Composition.packVersions`, optional, records the version of each pack a composition was written against; `createCompositionValidator(definitions, { packVersions })` refuses a composition stamped above a pack it holds, or naming more than `MAX_PACK_VERSIONS` packs ([Pack versions](composition.md#pack-versions)). `formatValidationErrors` formats the first `MAX_REPORTED_ERRORS` (20) findings and counts the rest, for a model or a log ([API](api.md)).
- **`./html`.** `collectHTMLStyles`, the style pass for a surface that draws its own markup; `createDistillateStyleAdapter` and `DistilleryCollectors`, the adapter the runtime builds from its packs' `distillery` fields; its context's `resolveClassName` takes the distilleries' own handle, so its type is `HTMLStyleAdapter<PrimitiveNode, DistilleryCollectors<THandle>, StyledRenderContext<THandle>>`, with `THandle` inferred from `PackDistillery<THandle>` and `DistilleryHandle` by default. `HTMLStyleAdapter` gains an optional `createLiveRenderContext(root)`, the context for live React renders into a document or shadow root; the Distillate adapter implements it, keeping one `<style>` in each root current ([Style adapters](rendering.md#style-adapters)).
- **`./react`.** `MarkdownContentOptions` and `MarkdownContentElement`: `renderMarkdownContent(content, { className })` calls `className` with each element it renders, named by its Markdown node, and puts the returned class on it, so a pack styles Markdown through its own handles. Without `className` the output is unchanged. `createDistillateStyleAdapter` and `DistilleryCollectors`, also on `./html`, for a host that never loads `react-dom/server`.
- **`./slack`.** `slackLimitProblems` and `unmodeledSlackBlockTypes`, to check a payload against `SLACK_LIMITS` ([Checking a Slack payload](slack.md#checking-a-slack-payload)). `clampMrkdwn`, which clamps `mrkdwn` without cutting a link, mention, or entity, and `clampEscapedMrkdwn`, which escapes plain text and fits it to a limit however much escaping grows it, without the entity a clamp after `escapeMrkdwn` can cut or the overflow a clamp before it can leave.
- **`./author`.** `checkComposition` and `CompositionCheck`, which parse, validate, and apply a frame's body rule to model output in one call; `describeProps` and `PropDescriptor` for props tables; `PrintCompositionRoot`, the `root` `printCompositionJsx` prints as `<Composition>` props.
- **`./testing`.** `customChecksOf` and `CustomChecksOptions`, every custom check reachable from a schema.
- **The runtime.** `@elastic/isomer-runtime/core` exports `createCoreIsomerRuntime`, the same runtime without `frames`, `html`, or `snapshot`, which never loads `react-dom/server`, for React Native, edge workers, and other hosts where it cannot run; `createIsomerRuntime` builds on it ([The core entry](../runtime/api.md#the-core-entry)). `runtime.stampPackVersions(composition)` returns a copy whose `packVersions` names each pack the body uses at its version, and `validate` and every validating surface refuse a composition stamped with a version above the pack the runtime holds ([Runtime](../runtime/runtime.md)). `createIsomerRuntime({ react })` takes `ReactRenderDefaults`, defaults every `react` render takes unless its own options set them, such as `{ wrapper: true }`. `runtime.surfaces.react.createLiveRenderContext(root)`, present when the style adapter has one, returns the context a React render into a shadow root passes ([Runtime options](../runtime/runtime.md#options), [Rendering React into the shadow root](../runtime/embedding.md#rendering-react-into-the-shadow-root)).
- **`@elastic/isomer-image-takumi`.** `createTakumiImageBackend({ maxPixels })` caps a PNG's width times height after `scale`, `8192 * 8192` by default, takumi's own ceiling; `png` rejects a larger raster before drawing it with an `IsomerError` whose `code` is `RASTER_OVER_BUDGET`, also exported. A content-height `png` lays out once more first, to know the height ([Image backend](../image-takumi/index.md)).
- **The Studio.** A config may export itself as `studioConfig` instead of as the default export; the default export wins when there are both. Without `createReactContext`, a React preview takes its context from `runtime.surfaces.react.createLiveRenderContext` for its shadow root, and shows the `html` surface only when it has neither that nor `stylesheet` ([The config](../studio/config.md)).

The SDK's [API reference](api.md) and the runtime's [API reference](../runtime/api.md) describe each in full.
