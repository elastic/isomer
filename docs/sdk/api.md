# API reference

What each entry point exports, and which ones cost you a dependency.

## Entry points

| Entry | Loads | Reach for it when |
| --- | --- | --- |
| `.` | zod and React; in Node also the GFM parser and serializer, which a bundler drops from a build that imports none of `./assembly`'s names | Defining primitives, packs, and frames, and the helpers their renderers call |
| `./assembly` | zod, React, and the GFM parser and serializer (`mdast-util-from-markdown`, `micromark-extension-gfm`, `mdast-util-to-markdown`, `mdast-util-gfm`) | Building a runtime from packs: the dispatcher, validator, parser, schema builders, and walks over a composition. `@elastic/isomer-runtime` does this for a host |
| `./studio` | nothing; it holds types alone | Typing an `isomer-studio.config.ts` |
| `./schema` | zod | A pack's schemas, where React and a DOM cannot load: `z`, `requiredString`, `unresolvedBodyNodeSchema`, `navigationHref`, `assetUrl`, `NAVIGATION_HREF_RULE`, `ASSET_URL_RULE`, and the types `PrimitiveNode`, `ActionEventRef`, `PrimitiveCatalogEntry` and `PrimitiveExample`, each the same as from `.` |
| `./html` | React, `react-dom/server`, and the JavaScript parser `acorn` | Rendering HTML, writing a style adapter |
| `./text` | nothing | Text envelopes |
| `./markdown` | zod and the GFM parser and serializer | Markdown envelopes and formatting |
| `./slack` | zod and the GFM parser and serializer | Block Kit types, limits, asset collection |
| `./react` | React | React content helpers and dispatcher context |
| `./author` | React | JSX front end, agent prompts |
| `./testing` | Node built-ins (`assert`, `fs`, `path`, `url`) | Pack conformance harness |

The error classes and codes and child walker are on both `.` and `./assembly`, since packs and hosts both use them.

## Root entry — contracts

| Export | What it is |
| --- | --- |
| `createChildNodeWalker` | Builds a `ChildNodeWalker`, which yields a `ChildNodeRef` (`{ node, path }`) per nested node across a heterogeneous inventory; also exported from `./assembly` |
| `definePrimitive` | Builds a `PrimitiveDefinition`; adds `id` and `surfaces` to its schema and closes it to unknown keys |
| `definePrimitiveFor` | `definePrimitive` bound to one pack's `PackTypes` |
| `definePrimitivePack` | Builds a `PrimitivePack`; its type argument `TTheme` is the palette its frames must supply |
| `UNCATEGORIZED_GROUP_TITLE` | `'Uncategorized'`: the index heading for primitives in no group, which a pack cannot use as a group title |
| `unresolvedBodyNodeSchema` | The child slot in a container's standalone schema |
| `exampleNodes` | A definition's example nodes, named or bare |
| `primitiveExamples` | A definition's examples as `{ name?, description?, node }` |
| `ICON_VARS` | The CSS variables a `PrimitiveIcon` paints with: `--isomer-icon-accent`, `-bg`, `-fg`, `-muted` |

Types: `PrimitiveDefinition`, `AnyPrimitiveDefinition`, `PrimitiveExample` (a named entry of `examples`), `ExampleNode` (the node type an entry holds), `PrimitiveIcon` (a definition's host-facing `{ svg }` glyph), `PrimitiveNode`, `PrimitiveSchema` (a `ZodObject`), `PrimitiveCatalogEntry`, `PrimitiveMetrics`, `PrimitiveChildRef`, `PrimitiveRenderContext`, `StyledRenderContext`, `PrimitiveStyleCollector`, `PrimitiveStyleCollectionContext`, `PackTypes`, `DefaultPackTypes`, `Renderer` (`(node, env)` — `env` is `SurfaceMap<T>[S]['env']`), `Renderers`, `RenderScope`, `ReactContextArg` (the optional-or-required context argument tuple for the dispatcher's and `RenderScope`'s `renderReact`), `SurfaceMap`, `SurfaceName` (`'react' | 'snapshot' | 'text' | 'markdown' | 'slack'`; the runtime's `html` surface wraps `react` and is not a name here), `AnySurfaceName` (a `SurfaceName` or any other string, for a surface a runtime registers), `SurfaceVisibility`, `PrimitivePack`, `AnyPrimitivePack`, `PrimitivePackInput`, `PackAuthoringOptions`, `PackInputBudget` (the limits a pack declares in `inputBudget`), `PackDistillery` (the part of a Distillate `Distillery` a pack's `distillery` must have, declared structurally), `DistilleryCollector`, `DistilleryHandle`, `PrimitiveGroup`, `Frame`, `FrameBody`, `FrameDispatcher`, `FrameHeader`, `FrameComposition`, `FrameSizing` (`fixed` or `content`, see `Frame.sizing`), `FrameViewport`, `FrameEstimateViewport` (the `{ width }` page `estimateHeight` measures for), `SnapshotHeightOptions` (the `{ width?, theme? }` a height estimate is told: the layout width and, on the `snapshot` surface, the frame's resolved theme the node draws in), `ThemePair`, `EnhancementDefinition`, `StyleHandle`, `Composition`, `CompositionMeta` (its advisory `meta`), `ActionEventRef` (what a context's `onEvent` receives).

For a [registered surface](dispatch.md#registered-surfaces)'s renderers: `SurfaceExtensions` (empty and augmentable, typing a registered surface's renderers), `ExtensionSurfaceName` (its keys), and `SurfaceEntry` (a surface's `SurfaceMap` entry, or an open one for a surface no augmentation types). The `SurfaceDefinition` a runtime registers is on `./assembly`.

`react` and `snapshot` renderers receive `env.theme`: the frame's resolved palette (`T['theme']`) when reached through the `snapshot` surface, `undefined` outside one. A pack whose `snapshot` renderers read tokens still declares them as `definePrimitivePack<TTheme>`'s type argument. `PrimitivePackInput.authoring` (a `PackAuthoringOptions`) is this pack's own contribution — `describe` — to the runtime's merged authoring schema, plus `groups` for an index catalog. A primitive's `catalog.description` is copied onto its `$def` (`describe` overrides it).

## Root entry — renderer helpers

| Export | What it is |
| --- | --- |
| `someBodyNode` | `(body, surface, predicate, walk)`: whether any node visible on a surface, or any child `walk` yields, matches; what an `EnhancementDefinition`'s `appliesTo` gates with, passing the `walk` it is handed |
| `isVisibleOnSurface` | Surface-visibility check from a node's own `surfaces` hint; a `SurfaceVisibility` (`{ name, visibleAs? }`) is admitted by either name |
| `nodeAnchor`, `NODE_ANCHOR_ATTRIBUTE` | Props a `react` renderer spreads on its root so its element can be found; empty unless the HTML surface, or outside it `context.anchors`, turns anchors on |
| `layoutRoom`, `LAYOUT_ROOM_ATTRIBUTE` | Props a renderer spreads on an element inside its node, such as a frame's body, so `checkLayout` measures the nodes nested in it against that element; rendered when `nodeAnchor` would be |
| `withNodeAnchors` | A view of a context with anchors on, as an enhancement declaring `anchors: true` turns them on |
| `withoutAnchors` | A context under which nothing renders an anchor, for content that is not one of a node's `children` |
| `contextWith` | `(context, key, value)`: a view of a context with one field replaced, keeping its getters, private state, methods (bound once) and prototype; what a container passes a child it gives its own field, such as a size |
| `layoutWidthOf` | The width the nodes drawn with a render context are laid out in: a `snapshot` frame's `contentWidth`, an `html` render's `width`, or the room a container states for a child; `undefined` where none was stated |
| `withLayoutWidth` | A view of a context that states that width: for a surface, a host's own `react` render, or a container giving a child less room. A context that is not an object carries none |
| `styleScopeOf` | The token every context one Distillate render makes shares across both HTML passes, or `undefined`; for a renderer that caches output per render |

## Root entry — errors

Also exported from `./assembly`.

| Export | What it is |
| --- | --- |
| `IsomerError` | Construction and authoring failures, identified by `name` and `code`. Codes name the condition, not the throwing module. |
| `isIsomerError` | Whether a thrown value is an `IsomerError` from any copy of the SDK, by `name` and a `code` in `ISOMER_ERROR_CODES`, never `instanceof`; pass a code to also require it |
| `CompositionValidationError` | Invalid composition, identified by `name`, `code` (`COMPOSITION_INVALID`), and `errors` |
| `isCompositionValidationError` | Whether a thrown value is a `CompositionValidationError` from any copy of the SDK, by `name`, `code`, and an `errors` array, never `instanceof` |
| `ISOMER_ERROR_CODES` | Every `IsomerError` code |

Types: `IsomerErrorCode`, `ValidationError` (an entry of `CompositionValidationError.errors`).

## Root entry — values, URLs, helpers

`assetUrl` and `navigationHref` (each taking an optional `max` length), `sanitizeAssetUrl`, `sanitizeNavigationHref`, `sanitizeParsedAssetUrl`, `sanitizeParsedNavigationHref`, `ASSET_URL_RULE`, `NAVIGATION_HREF_RULE`, `ASSET_URL_MESSAGE`, `NAVIGATION_HREF_MESSAGE`, `BLOCKED_HREF` — see [URL trust](url-trust.md).

`displayValueSchema`, `structuredValueSchema`, `namedColorSchema`, `formatDisplayValue`. A pack that accepts a structured value beside its own text schema, such as `z.union([plainText, structuredValueSchema])`, uses `structuredValueSchema` itself, so the authoring JSON Schema names it `structuredValue` and its formats stay the SDK's.

`oneLine` puts a string on one line: each run of whitespace holding a line terminator (`\r`, `\n`, U+2028, U+2029) becomes one space, and other whitespace stays. A renderer passes a one-line authored value through it on the text and Slack surfaces.

Value types: `DisplayValue`, `StructuredValue`, `StructuredValueFormat`, `NamedColor`, `RenderTheme` (`'light' | 'dark' | 'auto'`).

Zod helpers so a pack states constraints the same way everywhere: `z` and `requiredString`. Zod 4's `z.number()` already rejects `NaN` and both infinities, and an enum's error is worded centrally.

## `./assembly` — packs

What builds a runtime from packs. `@elastic/isomer-runtime` does it for a host, so a host rarely imports this entry; a pack does in its tests or host-side utilities.

| Export | What it is |
| --- | --- |
| `composePacks` | Flattens packs into one frozen inventory; rejects cross-pack duplicates |
| `bindFrame` | Erases a `Frame<TTheme>` into a `BoundFrame` |
| `describeCapabilities` | `(packs, { surfaces, formats? })`: reports primitives, the surfaces given, the formats they reach (every surface but `snapshot`, then `formats`), per-primitive support on each surface, and enhancements |
| `scopeScript` | Wraps one script body in its own function, for anything that joins bodies, such as a render joining its enhancements' scripts and its style adapter's `getScriptText`. It is here rather than on `./html` because it needs no server renderer. See [Enhancements](rendering.md#enhancements) |

Types: `BoundFrame`, `HostCapabilities`, `SurfaceSupport`.

## `./assembly` — dispatch

| Export | What it is |
| --- | --- |
| `createPrimitiveDispatcher` | Builds a `PrimitiveDispatcher` from a definition list; its options carry a `label` and the `surfaces` it registers beyond the built-in ones |
| `createChildNodeWalker` | Builds a `ChildNodeWalker`, which yields a `ChildNodeRef` (`{ node, path }`) per nested node across a heterogeneous inventory |
| `mapCompositionNodes` | `(composition, walk, fn)`: rebuilds a composition's body with `fn` applied to every node and every child `walk` yields, without recursion; a node nested in itself throws `CYCLIC_COMPOSITION` |
| `checkLayout` | Where a measured render's nodes run past their room or onto a sibling, as `LayoutFinding`s over a `LayoutBox` tree |
| `SURFACE_NAMES` | `['react','snapshot','text','markdown','slack']`, as const; `SurfaceName` is derived from it |
| `SURFACE_NAME_PATTERN` | The shape every name in a node's `surfaces`, and every registered surface's name, must have: a letter, then letters, digits, `_`, or `-` |

Types for [registered surfaces](dispatch.md#registered-surfaces): `SurfaceDefinition` (`{ name, renderer?, renderers?, fallback?, visibleAs? }`) and `AnySurfaceDefinition` (its erased form).

## `./assembly` — composition and validation

| Export | What it is |
| --- | --- |
| `createCompositionValidator` | Trusted-input validator: the input budget, the schema, then semantic passes, including the `packVersions` check against its `packVersions` option, at most `MAX_PACK_VERSIONS` packs; returns `{ valid, errors, warnings, composition }`, where `composition` is the checked copy. Its `surfaces` option names registered surfaces, which an allowlist may name and which get the empty-surface warning; a node's other unknown names are one warning for every surface it knows |
| `createCompositionParser` | Untrusted-input parser: the input budget, then the schema only |
| `checkInputBudget` | A plain copy of the input to parse in its place (`InputBudgetCheck`), or the refusal for input past `MAX_INPUT_DEPTH`, `MAX_INPUT_VALUES`, or `MAX_INPUT_CHARACTERS` (`INPUT_OVER_BUDGET`) or not plain data (`INPUT_NOT_PLAIN_DATA`); the validator and parser run it first |
| `isInputRefusal` | Whether a `ValidationError` is a `checkInputBudget` refusal, which, like a schema failure, no validation mode collects |
| `compositionToRender` | The validator's checked copy, which a validating render draws in place of its input; throws `CompositionValidationError` on `'throw'`, or in any mode on input refused by `checkInputBudget` |
| `formatValidationError` | A `ValidationError` as one `<path> (in <nodeType>) <message>` string |
| `formatValidationErrors` | The first `MAX_REPORTED_ERRORS` (20) findings through `formatValidationError`, then one `…and N more errors` line counting the rest |
| `warningsForSurface` | Narrows warnings to one surface |
| `getCompositionSchemaForDefinitions` | Memoized schema, keyed on array identity |
| `buildCompositionJsonSchema` | The shape `validate` accepts as JSON Schema draft 2020-12 (`CompositionJsonSchemaOptions`), for a host that checks structure outside TypeScript or digests the schema it validates against; refinements, the input budget and duplicate ids stay the validator's, and a `.pipe` or `.transform` projects one side only |
| `buildAuthoringJsonSchema` | Agent-facing projection: named shared defs, inlined scalars, no `id`/`surfaces`; a nested allowlist lists `surfaceNames` (default `SURFACE_NAMES`) as its `enum` |
| `authoringSchemaSubset` | The `$defs` some types reach in an authoring schema, with the body-node union stubbed |
| `formatZodIssues` | Zod issues as `ValidationError`s |

Types: `ValidationResult`, `CheckedValidationResult` (`ValidationResult` plus `composition`), `CheckedComposition`, `ValidationWarning`, `ValidationErrorMode`, `InputBudget`, `InputBudgetCheck`, `ParsedComposition` (`{ valid, errors, composition? }`), `AuthoringJsonSchemaOptions`, `ChildNodeWalker`, `ChildNodeRef`, `PrimitiveDispatcher`, `LayoutBox`, `LayoutFinding`.

## `./studio`

The types of an `isomer-studio.config.ts`, so a pack types its config with only the SDK installed while the Studio runs through `npx`: `export default { … } satisfies StudioConfig`. `StudioConfig`, `StudioApp` and `StudioAppProps` take the runtime's type as an argument, defaulting to `StudioConfigRuntime`, the part of what `createIsomerRuntime` returns that the SDK can describe without the runtime; `StudioConfig` also takes the theme its runtime's frames read, which types the `StudioRuntimeInputs` a [`runtime` function](../studio/config.md#a-runtime-of-your-own) is handed. The rest are `StudioCompose`, `StudioPreset` and `StudioPresetFrame`, for a package's [preset](../studio/config.md#presets), `StudioTheme`, `StudioStylesheetFile`, `StudioAppPage`, `StudioAppSurface`, `StudioPreviewProps`, `StudioSurfaceProps`, `PreviewZoom` and `RenderPdf`. `@elastic/isomer-studio` exports the same types with its runtime type filled in; see [The Studio's config](../studio/config.md#typing-the-config).

## `./html`

`renderHTMLWithDispatcher` and the types a style adapter is written against: `HTMLStyleAdapter`, `HTMLRenderOptions`, `HTMLRenderResult`, `HTMLRenderDispatcher`, `EnhancementDefinition`. `createDistillateStyleAdapter`, given every pack's distillery, is the adapter the runtime builds from its packs' `distillery` fields, and `DistilleryCollectors` its per-render collector, one per distillery; see [Style adapters](rendering.md#style-adapters). `HTMLRenderOptions.enhancements` is a list of enhancement ids; the render keeps the first definition of each that applies to the body and emits its script once, in its own function scope. `HTMLRenderOptions.anchors` turns anchors on directly, for tests. `HTMLRenderOptions.scheme` resolves the stylesheet's `light-dark(…)` to one scheme, as the `snapshot` surface asks for.

`collectHTMLStyles` is the style pass that render runs ahead of its markup, for a surface that draws its own: it takes the adapter, settled options, every composition the one stylesheet serves, the enhancement scope, and a `render` for the discarded collection pass, and returns the CSS and the render context that resolves against it. The runtime's `snapshot` surface runs it over a deck's pages with no enhancement definitions.

## `./react`

`renderCompositionContent`, `renderMarkdownContent` (content built with `md`, or `md.authored` source, as React elements: the Markdown and Slack surfaces' parse, with links and images under their URL policy; `MarkdownContentOptions` with its `className` puts a pack's class on each element by its `MarkdownContentElement`), `wrapCompositionContent` (the `.isomer[.framed][.fluid]` `section` the `html` surface's wrapper also emits, for a React-only host; `CompositionWrapperOptions` carries `framed`, `fluid`, `theme`, `defaultAriaLabel`), `applyEnhancements` (the enhancement definitions that apply to a body, the first of each id and limited to `requested` ids when given as a list (`true` for all), as the `html` surface resolves them, and a view of the render context carrying their ids as `enhancements`, with `anchors` on when one asks).

The browser-side helpers, exported here rather than from the root entry: `runEnhancementScript` takes a `scripts: 'host'` render's `js` and the `.isomer` section the host inserted, and runs the one against the other; `mountHtml` inserts a `scripts: 'embedded'` render's `html` into a light-DOM container and runs its enhancement script, which `innerHTML` alone never does; `findNodeElementPairs` lists each `react`-visible node of a body, in pre-order, with its anchored element under a DOM root; `measureDom` returns the `LayoutBox` tree a browser laid an element out as, for `checkLayout`.

`createDistillateStyleAdapter` and `DistilleryCollectors` are exported here as well as from `./html`, so a runtime that styles live React renders without the `html` surface, such as `@elastic/isomer-runtime/core`, loads no `react-dom/server`.

## `./text`, `./markdown`, `./slack`

`./text` — `renderTextEnvelope` with `TextEnvelopeOptions`, and `TextEnvelopeDispatcher`. Text formatting is pack-owned; the SDK ships no house style.

`./markdown` — `renderMarkdownEnvelope` with `MarkdownEnvelopeOptions` and the `MarkdownNodeOptions` (`baseUrl`) it extends, `MarkdownEnvelopeDispatcher`, the `md` builder with `MarkdownBlock`, `MarkdownInline`, `MarkdownInlineInput`, and `MarkdownContent`, `serializeMarkdown`, `markdownContentToText` for the same content as plain text, which a `text` renderer returns, `exceedsParseBudget`, and `splitAuthoredMarkdown` with `AuthoredMarkdownSegment`, which splits authored Markdown at a host's own elements ([Splitting authored Markdown](rendering.md#splitting-authored-markdown-at-host-elements)).

`./slack`:

- **The envelope:** `renderSlackEnvelope` with `SlackEnvelopeOptions` and `SlackEnvelopeResult`, `SlackEnvelopeDispatcher`, `SlackNodeOptions` (the options `SlackEnvelopeDispatcher.renderSlack` is passed), `SLACK_LIMITS`, `SlackAssetCollector` (a `slack` renderer's `collector`), and `SlackAssetRequest` (an entry of `SlackEnvelopeResult.assets`).
- **Arranging blocks:** `slackContainer` with `SlackContainerOptions` for a titled section ([Titled sections on Slack](slack.md#titled-sections-on-slack)), and `slackLayout` with `SlackLayoutCell` and `SlackLayoutOptions` for cells side by side ([Side by side on Slack](slack.md#side-by-side-on-slack)).
- **Blocks with a fallback** ([Blocks with a fallback](slack.md#blocks-with-a-fallback)): `slackWithFallback` for a block that has to stand down where Slack would reject it, `SlackEnvelopeOptions.nativeBlocks` to post every such block's fallback instead, `SlackNativeFallback` for what `SlackEnvelopeOptions.nativeFallback` puts in a native block's place, and `markdownContentToEnvelopeBlocks` to build a node's Markdown blocks as the dispatcher's fallback does, such as the text around a native block.
- **Naming blocks:** `SlackBlockOf` (`SlackBlockOf<'section'>`, `SlackBlockOf<'data_visualization'>`) and `SlackElementOf` (`SlackElementOf<'button'>`) name a block, or an `actions`, `section` accessory, or `rich_text` element, by its `type`; `SlackDataVisualizationChart` is what a `data_visualization` block draws and `SlackDataVisualizationDatum` one labelled value.
- **Checking a payload:** `slackLimitProblems` and `unmodeledSlackBlockTypes` against `SLACK_LIMITS` ([Checking a Slack payload](slack.md#checking-a-slack-payload)), and `slackBlockKitBuilderUrl` to open a payload's blocks in Block Kit Builder.
- **Blocks Isomer does not model yet:** `unmodeledSlackBlock`, `isUnmodeledSlackBlock`, and `isModeledSlackBlockType` ([Slack blocks Isomer does not model yet](slack.md#slack-blocks-isomer-does-not-model-yet)).

Block Kit types: `SlackBlock`, the union every Slack renderer returns, and the pieces a renderer building rich text or a table names: `SlackRichTextBlockElement`, `SlackRichTextSection`, `SlackRichTextInline`, `SlackRichTextText`, `SlackTagColor`, `SlackTableCell`, and `SlackDataTableCell`. Narrow `SlackBlock` by `type` for any other block. `SlackBlock` grows in minor releases as Isomer models more of Block Kit, so an exhaustive `switch` on its `type` needs a `default`.

mrkdwn formatters: `escapeMrkdwn`, `bold`, `italic`, `code`, `codeBlock` (each escapes its text, code included), `link`, `slackLinkUrl` (the URL `link` would link, or `null`), `clampSlackText`, `clampMrkdwn` (`clampSlackText` for `mrkdwn`, never cutting inside a `<…>` link or mention or an entity), `clampEscapedMrkdwn` (plain text escaped and clamped to fit, however much escaping grows it), and `markdownContentToSlackBlocks` for content built with `md`, or `markdownContentToEnvelopeBlocks`, which leaves an empty table cell empty for the envelope to fill, as the dispatcher's own fallback does; `link` and `slackLinkUrl` take an optional `baseUrl` last and `markdownContentToSlackBlocks` takes `{ baseUrl }`, which relative links resolve against; wrap GFM a host already has in `md.authored` to translate it.

`./assembly`, `./markdown`, and `./slack` load the GFM parser for authored Markdown sanitization. The root loads it too when Node loads it directly; a bundle of the root alone leaves it out.

## `./author`

JSX: `fromChildren`, `fromTextChildren`, `fromNodeChildren`, the brands they put on a field, which a pack's emitted declarations name (`AuthoredChildBrand`, `AuthoredToItemBrand` on a `toItem` field, whose item brands the shim leaves alone, `AuthoredTextBrand`, `AuthoredNodesBrand`), `AuthorChildContext`, `readAuthoredSpec` (a schema's branded fields, as [JSX](authoring.md#jsx) describes), `buildJsxShim`, `JsxShim`, `CompositionAuthorProps`, `AuthorComposition`, `textFromChildren`, `printNodeJsx` and `printCompositionJsx` (a node or body as the JSX the shim reads back to it, from a `PrintJsxEnv`; `printCompositionJsx`'s `root`, a `PrintCompositionRoot`, prints a composition's fields as `<Composition>` props).

Editor declarations: `buildAuthoringDeclarations` (`AuthoringDeclarationsOptions`), an ambient `.d.ts` module for an authoring schema's primitives and, with `jsx`, their JSX components; `authoringBodySchema`, an authoring schema's `body` as a schema of its own, carrying the `$defs` it reaches.

Props tables: `describeProps` (`schema, types`), each type's properties in an authoring schema as `PropDescriptor`s, the list the runtime's [`describePrimitives`](../runtime/authoring-context.md) returns as `props`.

Model output: `checkComposition` (`runtime, value, frame?`) parses a value of unknown shape through the runtime's `parse`, so schema defaults and transforms apply, validates the parsed copy once through its `validate`, then applies the frame's body rule, as a `CompositionCheck`: `{ valid: true, composition }` with the copy `validate` checked, or `{ valid: false, errors }`, where a frame rule's error has an empty path and `composition` is kept when only the frame's rule failed. Both carry `warnings`.

Agent prompts: `buildAuthoringPrompt` (`AuthoringPromptContext`), `formatPrimitiveEntry` (one full catalog bullet), `AuthoringProfileId`, `AuthoringViewSummary`. `WithNodeFields` is on the root entry, next to `definePrimitive`.

## Testing

From the `./testing` subpath, `runPrimitiveInventoryConformance` checks the inventory itself: every definition has an example, `catalog.name` and example names are non-empty, example names are unique within a definition, each example's `type` matches, and `catalog.example` parses or matches a published example. `primitiveConformanceRows` crosses every definition's examples (`exampleName` is set for a named one) with the cases for `it.each`. `CONFORMANCE_FIXTURE_TITLE` is the title `wrapComposition` must use, and `CONFORMANCE_FOREIGN_MARKER` is the string a container's `nestForeignChild` case checks for. `assertPackRegistrationComplete` separately checks that every directory under a pack's `src/primitives/` is registered. `assertPackIconsValid` checks every icon in a pack's `icons` against the [icon rules](primitives.md#names-and-icons), throwing one error that names each offending type; it reads no filesystem. `customChecksOf` (`schema, { skip }`, a `CustomChecksOptions`) returns every custom check reachable from a schema, for a test that each one's rule is [stated where an agent reads it](packs.md#stating-what-a-refinement-checks); `skip` stops the walk at another primitive's schema.

### The harness contract

A pack supplies a `PrimitiveConformanceHarness` closing over its own dispatcher, frame, and theme; `createRuntimeConformanceHarness` from `@elastic/isomer-runtime/testing` derives one from an `IsomerRuntime`, and a pack passes only what the runtime cannot answer. Unsuffixed members take one node; `Composition`-suffixed members take the whole composition.

| Member | Required | Contract |
| --- | --- | --- |
| `wrapComposition` | yes | Smallest composition holding one node, titled `'Conformance fixture'` |
| `validateNode`, `validateComposition` | yes | Validation errors for a node; whole-composition `ValidationResult` |
| `renderReact`, `collectStyles` | yes | Must not throw; `renderReact` returns something other than `undefined` |
| `renderText`, `renderMarkdown` | yes | Non-whitespace strings |
| `renderSlack` | yes | At least one block; the markdown fallback counts |
| `renderTextComposition`, `renderMarkdownComposition` | yes | Whole-composition envelopes, title included |
| `renderSlackComposition` | yes | A `PrimitiveConformanceSlackResult` led by a `plain_text` header block |
| `renderSnapshotNode`, `estimateSnapshotHeight` | no | Skipped when absent. `sizesFromNodeHeights: false` skips the height case for a fixed-size frame |
| `renderHTML` | no | Honors `PrimitiveConformanceHtmlOptions` (`css`, `names`, `anchors`); skipped when absent |
| `anchorWalk` | no | The child walker over every definition rendered with; set it once every `react` renderer spreads `nodeAnchor`, to turn on the anchor case |
| `assertVarRefsHaveDeclarations` | no | Throws for a `var(--x)` with no declaration; skipped when it or `renderHTML` is absent |
| `renderSnapshotComposition` | no | Resolves to a `PrimitiveConformanceSnapshotResult` with non-empty `html`; skipped when absent |
| `nestForeignChild` | no | Returns the container with a child from a pack it does not own; skipped when absent |

The cases, one per example: the node validates alone and inside a composition; `react`, `text`, `markdown`, and `slack` render non-empty output; style collection does not throw; a container recurses through `scope` for a foreign child (its text and markdown must contain `CONFORMANCE_FOREIGN_MARKER`); `snapshot` dispatch does not throw and the height estimate is positive and finite; `renderHTML` wraps the body in a `<section>` with no validation errors and no script bytes; it renders no node anchors unless asked, and, with `anchorWalk` set, one anchor per node when asked; every `var(--x)` the CSS references is declared; every readable class in the markup has a selector in the CSS; the text and markdown envelopes carry the fixture title; the Slack envelope leads with a header block; and the SVG composition renders complete markup.

## Where the code is

Imports flow one direction: `composition/` → `define/` → `pack/` → `validate/` → `render/`. `studio/` holds the Studio config types and may import any stage before it; `author/` and `testing/` may import any stage; stages must not import fronts. ESLint enforces it, and that the SDK never imports the runtime. `check:module-graph` walks each entry's built output and fails when it reaches a dependency the entry must not load: `react-dom` from `.`, `./assembly`, `./text`, `./markdown`, `./slack`, or `./author`, `react-dom/server` from `./react`, React or the GFM packages from `./schema`, and React, zod or the GFM packages from `./studio`, which holds types alone.

| Stage | Owns |
| --- | --- |
| `composition/` | Wire types, color tables, `ValidationError`, `CompositionValidationError` |
| `define/` | `definePrimitive`, `Frame`, `SurfaceMap`, Slack payload types, zod helpers |
| `pack/` | `definePrimitivePack`, `composePacks`, capabilities, `EnhancementDefinition` |
| `validate/` | Composition schema and identity cache, validator, parser, URL trust, JSON Schema |
| `render/` | Dispatcher, envelopes, HTML/text/markdown/Slack, `formatDisplayValue` |
| `studio/` | `StudioConfig` and the other Studio config types |

Stage barrels and entry barrels are both hand-maintained, because the selection is the point. A subpath gets a file in `src/entries/` when its public surface spans more than one module or needs a package-level name: `.` and `./assembly` draw from every core stage, each surface entry combines the shared envelope contract with that surface's formatter, and `./react` holds composition-level React helpers and dispatcher context. `./author`, `./studio` and `./testing` are single-module surfaces and point straight at their barrel.

| Concern | Path |
| --- | --- |
| Wire types | `src/composition/` |
| Slack payload types | `src/define/slack_blocks.ts`, `src/define/slack_assets.ts` |
| Primitive contract | `src/define/primitive_module.ts` |
| Frame contract | `src/define/frame.ts` |
| Pack contract | `src/pack/primitive_pack.ts` |
| Pack composition | `src/pack/compose.ts` |
| Dispatcher | `src/render/primitive_dispatch.ts` |
| Composition schema | `src/validate/composition_schema.ts` |
| Validation and parsing | `src/validate/validation.ts` |
| JSON Schema projection | `src/validate/json_schema.ts`, `src/validate/authoring_schema.ts` |
| URL policy | `src/validate/url.ts` |
| HTML renderer and style-adapter contract | `src/render/html/envelope.ts` |
| Envelopes | `src/render/<surface>/envelope.ts` |
| Enhancements | `src/render/html/enhancements.ts` |
| Authoring front ends | `src/author/` |
| Entry barrels | `src/entries/` |
