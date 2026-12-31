# Runtime

A runtime is the assembled machine. A [pack](packs.md) is a vocabulary and a [frame](frame.md) is a document; the runtime is what turns them into something a host can call — one dispatcher, one validator, one parser, a view registry, and one [surface](surfaces.md) per output format, all agreeing on the same inventory.

```ts
const runtime = createIsomerRuntime({
  packs: [componentsPack, chartsPack],
  frames: { card: cardFrame },
  styleAdapter: htmlStyleAdapter,
});
```

Build one per process, at module scope. It is a plain object with no lifecycle and nothing to dispose. `packs` is required.

A host where `react-dom/server` cannot load, such as React Native or an edge worker, builds with `createCoreIsomerRuntime` from `@elastic/isomer-runtime/core`: the same runtime, options, and refusals, without `html` or `snapshot`. A host that wraps the runtime in one factory for its browser and server code builds on `./core` too, and its server registers `htmlSurface` and `snapshotSurface` from `./html` and `./snapshot` through `surfaces` ([API](api.md#adding-html-and-snapshot)). `createIsomerRuntime` is that runtime with `html` and `snapshot` added.

## Options

| Option | Cardinality | Decides |
| --- | --- | --- |
| `packs` | one or more | The vocabulary — which node types exist. **Additive**: packs compose. |
| `frames` | a named map | Which documents the `snapshot` surface can draw. **Exclusive**: one per render. |
| `defaultFrame` | one name | The frame a render that names none gets. Required past one frame. |
| `formats` | any number | Formats the host ships beyond the runtime's own, reported by `getCapabilities`: a rasterizer's list, such as a takumi backend's `formats`. |
| `views` | any number | Views pre-registered on the runtime's view registry. |
| `rendererOverrides` | per type, per surface | One renderer replaced without forking a pack. |
| `styleAdapter` | at most one | The HTML surface's CSS and class-name strategy. Defaults to one Distillate adapter over the packs' distilleries, or else the one pack adapter; required to choose when a pack adapter sits beside another pack's adapter or distillery, and when any pack declares `collectStyles` and no pack `styleAdapter` serves it, since the Distillate adapter never runs the hook. |
| `react` | optional | Defaults every `react` render takes unless its own options set them: `{ wrapper: true }` wraps each in the `.isomer` root without passing `wrapper` on every call. |
| `defaultAriaLabel` | one string | Fallback `aria-label` when the composition has neither `meta.ariaLabel` nor a `title`. Defaults to `'View'`. |
| `authoring` | optional | Options for the authoring schema and declarations `getAuthoringContext` returns: the SDK's `AuthoringJsonSchemaOptions` plus `jsx`. |
| `inputBudget` | optional | Limits `checkInputBudget` applies in `parse`, `validate`, the `html`, `text`, `markdown`, `slack`, and `snapshot` surfaces, and `viewRegistry.request` input; `react` does not validate, so it is not checked. Defaults to the packs' budget: per limit, the largest any pack declares, never below the SDK's default. Each limit set here replaces that limit alone; see [the input budget](../sdk/composition.md#the-input-budget). |

A runtime is homogeneous in its theme. `TTheme` resolves from the packs — each declares the palette its `snapshot` renderers read — and every frame in the map must supply it, so a mismatch is a compile error rather than a render-time failure. Packs wanting different palettes belong in different runtimes; see [Frame](frame.md).

`styleAdapter` is the runtime's only CSS seam, and a host normally omits it. Packs declare their Distillate distillery, and one adapter styles every pack through them all; a pack styled without Distillate ships its own adapter instead, which runs only when it is the one source. `styleAdapter` replaces them all, which is how a host styles every pack with one engine or supplies a no-op for CSS it does not want; see [Surfaces](surfaces.md).

A CSS-bearing pack (any primitive declaring `collectStyles`) with no adapter from either side also throws, as does one the packs' distilleries would style, since the Distillate adapter never runs the hook — the silent drop is the likelier footgun.

A `collectStyles` hook mutates whatever collector the serving adapter created, and the runtime erases that type, so a pack written against a different engine composes cleanly and corrupts the collector at render. `styleCollector` on the pack and on the adapter names the shape each expects; a mismatch throws `INCOMPATIBLE_STYLE_COLLECTOR`, naming the pack, the primitive, and both collectors. Every pack must agree with the adapter that styles it. Omitting the tag on either side opts out.

## Typing the host and render contexts

The factory has three type parameters: `THostContext` is what a view's `build` receives, `TRenderContext` is what a pack's `react` renderers receive, and `TTheme` is the palette. `TTheme` is inferred from `packs`. `THostContext` is inferred from `views`, and is `unknown` without them.

A host that registers its views later, or none at construction, names its context with `createIsomerRuntimeFor`, or `createCoreIsomerRuntimeFor` from `./core`. Each takes the context alone and returns the factory with it bound, so the theme, the snapshot surface, and any registered surfaces are still inferred from the options:

```ts
import { createIsomerRuntimeFor } from '@elastic/isomer-runtime';

const createRuntime = createIsomerRuntimeFor<Session>();
const runtime = createRuntime({
  packs: [chartsPack],
  frames: { charts: chartsFrame },
});

runtime.viewRegistry.register(serviceHealthView); // a view that builds with a Session
await runtime.viewRegistry.request('observability.serviceHealth', session);
```

Naming `Session` on `createIsomerRuntime` itself does not work: TypeScript infers all of a call's type arguments or none, so `TTheme` falls to its default, `never`, and every frame is refused. Without either form, the runtime's context is `unknown`, and `viewRegistry.register` refuses a view that builds with a narrower one.

`TRenderContext` is inferred from `styleAdapter` alone, so a host that supplies none gets the SDK's `PrimitiveRenderContext` even when a pack narrows its context, as a `chartsPack` whose renderers read a `ChartsRenderContext` would. `react.render`'s `context` is then typed too wide to carry the pack's fields. Naming all three parameters positionally fixes the binding:

```ts
import {
  type ChartsFrameTheme,
  type ChartsRenderContext,
  chartsFrame,
  chartsPack,
} from '@elastic/isomer-primitives-charts';

const runtime = createIsomerRuntime<unknown, ChartsRenderContext, ChartsFrameTheme>({
  packs: [chartsPack],
  frames: { charts: chartsFrame },
});

runtime.surfaces.react.render(composition, { context: { scheme: 'dark' } });
```

`unknown` in the first position keeps the host context unconstrained; pass the type views build with instead when the runtime registers views. Every parameter is named here, so `TTheme` must be too. Omitting the positional form is fine for a runtime that never passes a narrowed `context` to `react.render`.

## What it returns

| Member | What it is |
| --- | --- |
| `packs` | The packs supplied, with renderer overrides applied |
| `primitives` | Every pack's definitions, flattened — the dispatcher's inventory |
| `surfaces` | `{ react, html, text, markdown, slack, snapshot }` — `snapshot` is `undefined` without `frames`, and typed present with them |
| `viewRegistry` | Register, list, get, and request registered views |
| `validate(composition)` | The input budget, the schema, then the semantic passes, all on one plain copy; returns errors, warnings, and that copy. Refuses a composition whose `packVersions` names one of its packs above that pack's `version` |
| `parse(value)` | Schema only, for untrusted input; returns a composition or errors |
| `getAuthoringContext()` | Authoring schema, catalog, and live view summaries for an agent |
| `getCapabilities()` | The primitive types, surfaces, formats, per-primitive surface support, and enhancements this host supports |
| `getCompositionSchema()` | The same schema `validate` / `parse` use internally |
| `stampPackVersions(composition)` | A shallow copy whose [`packVersions`](../sdk/composition.md#pack-versions) names each pack the body uses, nodes in declared children and `fromNodeChildren` fields included, at its `version`, or the version already recorded if that is a higher integer. Entries for packs the body does not use are kept as recorded, so stamping never hides a newer one. It checks nothing, so validate first, and stamp before storing |

## What it refuses, and when

Composition errors throw from `createIsomerRuntime` at host startup as `IsomerError`, with the offending name in the message and the rule's `code` on the error. A host boots or it does not; nothing waits for the first unlucky render.

| Rule | `code` | Message |
| --- | --- | --- |
| At least one pack | `EMPTY_PACKS` | `at least one primitive pack is required` |
| `frames`, when given, is non-empty | `EMPTY_FRAMES` | `frames is empty; omit it to build a runtime without the snapshot surface` |
| `defaultFrame` is given only with `frames` | `UNKNOWN_FRAME` | `defaultFrame "…" was given but no frames were supplied` |
| On the core runtime, `snapshotSurface` is registered only with `frames` | `EMPTY_FRAMES` | `the snapshot surface draws inside a frame; pass frames to register it` |
| On the core runtime, each surface is registered once, and none of `react`, `text`, `markdown`, or `slack` | `DUPLICATE_SURFACE` | `surface "html" is registered more than once` |
| A registered surface's name is a letter, then letters, digits, `_`, or `-`, and not `native` | `INVALID_SURFACE_NAME` | `` surface name "1st" must be a letter, then letters, digits, `_` or `-`, and not `native` `` |
| Each key of a registered surface's `renderers` names a registered primitive type | `UNKNOWN_PRIMITIVE_TYPE` | `surface "terminal" has a renderer for unregistered primitive type "…"` |
| No two packs share an `id` | `DUPLICATE_PACK_ID` | `"components" names more than one pack; pack ids must be unique` |
| No node type owned by two packs | `DUPLICATE_PRIMITIVE_TYPE` | `primitive type "table" registered by "components" and "charts"` |
| No enhancement id owned by two packs | `DUPLICATE_ENHANCEMENT` | `enhancement "tableSort" registered by "components" and "charts"` |
| An override names a registered type | `UNKNOWN_PRIMITIVE_TYPE` | `renderer override targets unregistered primitive type "…"` |
| An override names a real surface key | `UNKNOWN_SURFACE` | `renderer override for "table" targets unknown surface "…"` |
| `defaultFrame` is one the runtime holds | `UNKNOWN_FRAME` | `defaultFrame "…" is not one of the supplied frames (…)` |
| Two or more frames name a default | `AMBIGUOUS_FRAME` | `2 frames supplied (…), so defaultFrame is required` |
| A CSS-bearing pack has a `styleAdapter` | `MISSING_STYLE_ADAPTER` | `pack "…" primitive "…" declares collectStyles but no styleAdapter was supplied` |
| A pack `styleAdapter` is the only pack-level style source, unless the host passes one | `AMBIGUOUS_STYLE_ADAPTER` | `pack "…"'s styleAdapter and … each style the HTML surface` |
| No pack declares `collectStyles` when the packs' distilleries style the runtime, unless the host passes `styleAdapter` | `INCOMPATIBLE_STYLE_COLLECTOR` | `pack "…" primitive "…" declares collectStyles, which the Distillate style adapter never runs` |
| Every CSS-bearing pack's `styleCollector` matches its adapter's | `INCOMPATIBLE_STYLE_COLLECTOR` | `pack "…" primitive "…" collects styles into a "…" collector, but … creates a "…" one` |

Duplicate pack ids, node types, and enhancement ids are the SDK's `composePacks` rules. The type and enhancement checks name every offender rather than failing on the first, so a bad three-pack composition reports all three at once.

## Construction order

The order is load-bearing in three places.

The runtime's own admission runs first, against the packs exactly as the host passed them: at least one pack, and an adapter for any pack that collects styles. `frames` and `defaultFrame` are checked next. Renderer overrides are merged next, and they replace `renderers` only — never `collectStyles` — so the pre-override inventory gives the same CSS-bearing answer as the post-override one.

The overridden packs then go through the SDK's `composePacks`, which rejects duplicate node types and enhancement ids and returns the one flattened inventory every consumer shares. The SDK's validator and parser memoize on that array's identity, so the dispatcher, the validator, the parser, the authoring context, and every surface see the same overridden definitions and no consumer recomposes the discriminated union.

One runtime-wide fact is gathered as a union across packs while this happens: which node types are pictures rather than text, so Slack uploads a chart instead of approximating it in markdown. A missing `metrics.snapshotHeight` is not one of these. The `snapshot` surface reports it for the frame a render measures with.

## Next

[Packs](packs.md) · [Frame](frame.md) · [Surfaces](surfaces.md) · [API reference](api.md)
