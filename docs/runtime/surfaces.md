# Surfaces

A surface is one way the runtime renders. Every surface takes the same `Composition` and exposes the same two methods — `render` for a whole composition, `renderNode` for a single node — so a host picks a surface by the channel it is answering into, not by what the composition contains. Five surfaces produce a format a host ships as is; the sixth, `snapshot`, produces what a rasterizer turns into PNG, SVG, or PDF ([Surfaces and formats](#surfaces-and-formats)).

```ts
runtime.surfaces.text.render(composition);
runtime.surfaces.slack.render(composition, { collectAssets: true });
```

## The six

| Surface | `render` returns | Validates | Options |
| --- | --- | --- | --- |
| `react` | `ReactNode` | no | `context` (required only if the pack narrows it), `heading`, `wrapper`, `enhancements` (ids or `true`) |
| `html` | `HtmlRenderResult` | yes | `theme`, `scheme`, `fluid`, `framed`, `heading`, `width`, `css`, `scripts`, `minify`, `enhancements` (ids or `true`), `anchors`, `onValidationError` |
| `text` | `string` | yes | `heading`, `onValidationError` |
| `markdown` | `string` | yes | `heading`, `baseUrl`, `onValidationError` |
| `slack` | `{ text, blocks, assets, withoutNativeBlocks? }` | yes | `heading`, `text`, `collectAssets`, `baseUrl`, `nativeBlocks`, `nativeFallback`, `onValidationError` |
| `snapshot` | `SnapshotRenderResult` | yes | `frame`, `width`, `height`, `theme`, `anchors`, `onValidationError` |

`HtmlRenderResult` is `{ html, css, js, body, measurement, validationErrors }`. `scheme` resolves the stylesheet's `light-dark(…)` values to one scheme; a browser resolves them itself, so an `html` host rarely sets it, and the `snapshot` surface sets it for its own render. [Embedding](embedding.md) covers getting that markup, stylesheet, and script onto a page a host already controls, including when to render with `scripts: 'host'`. The `snapshot` entry is `undefined` unless the runtime was given [frames](frame.md), and the factory's return type tracks which.

All six are synchronous.

`heading` defaults to `true` wherever it appears: the composition's title and subtitle open the output, as an `h2` and `p.sub` on `react` and `html`, an `h1` and italic line in Markdown, an uppercased line in text, and a `header` and `context` block in Slack. Pass `false` when the host already shows the title, or the body opens with its own heading, as a slide does. Slack then leaves them out of its fallback `text` too, and `html` still uses the title for the wrapper's `aria-label`.

## Validation posture

Whether a surface validates is a declared field on its type — `readonly validating: true` or `false` — so a host can reason about it without reading implementations.

The HTML surface reports: the render proceeds and the findings come back as `validationErrors` on the result, because a partial document is still worth showing. The other four validating surfaces throw `CompositionValidationError` by default, because a string, a Slack payload, or an image has no place to carry findings and would otherwise go out as if it were sound. `onValidationError` flips either posture: `'throw'` on HTML, `'ignore'` on the rest to validate and render anyway, discarding the findings. What it cannot flip: input refused before parsing, over its [input budget](../sdk/composition.md#the-input-budget) or not plain data, and input the schema rejects throw on every validating surface, since nothing checked is left to render. `'collect'` and `'ignore'` apply to the semantic findings on a composition the schema accepts, such as duplicate ids.

On `text`, `markdown`, `slack`, and `snapshot`, an unrecognized `onValidationError` throws `IsomerError` with code `INVALID_VALIDATION_ERROR_MODE`.

A validating surface renders the plain copy its validation checked, never the value it was handed, so a getter or `Proxy` cannot pass validation with one value and render another. `renderNode` holds to the same contract: it validates the node as the sole node of a view, under the same input budget, takes `onValidationError` with the surface's `render` default, and renders the checked copy.

React is the exception, deliberately. It is the interactive target, where a partial render beats a thrown error and a host would rather show the parts of a composition that are well-formed. `surfaces.react.render` will render a composition that `runtime.validate` rejects. It renders the value it is given, reading it as it draws. A host that wants the other behaviour validates first and renders the result's `composition`.

## React returns content, not a document

The React surface emits an `h2` and a `p.sub` for the composition's title and subtitle, then the body nodes, inside a dispatcher context provider. The wrapper element, the `aria-label`, the `data-theme` attribute, and the stylesheet belong to the host — by default. Pass `wrapper` and `render`/`renderNode` wrap the content in the same `.isomer[.framed][.fluid]` `section` the `html` surface emits, with the same `aria-label` fallback and `data-theme`, instead of every React-only host reimplementing those class names. An explicit `light` or `dark` theme also sets `color-scheme` on that `section`, so the pack's `light-dark()` colors follow the composition rather than the page; `auto`, or any other value, sets neither:

```ts
runtime.surfaces.react.render(composition, { wrapper: true });
runtime.surfaces.react.render(composition, {
  context: { onEvent },
  wrapper: { fluid: true, theme: 'dark' },
});
```

Omit `wrapper` and the surface returns bare content. A host that wants the wrapper on every render sets it once on the runtime, and a render's own `wrapper`, including `false`, still wins:

```ts
const runtime = createIsomerRuntime({ packs, react: { wrapper: true } });
```

Pass `enhancements` to render with a pack's enhancements, by id or `true` for all of them, exactly as on the `html` surface: ids resolve against the enhancements the runtime's packs register, and an id none registers is ignored. Those whose `appliesTo` finds something in the body reach every renderer as `context.enhancements`, and turn node anchors on when one declares `anchors: true`. Each one's `script` runs once against the `wrapper` section when it mounts, and a new composition or node object mounts a fresh section, so a script never runs twice on the same elements. A script needs `wrapper`; without one the surface warns once for that composition and runs nothing. An enhancement the host drives, with no `script`, needs no wrapper: the host finds the parts it acts on with `findNodeElementPairs` after the render commits.

`renderNode` takes `ReactRenderNodeOptions`, which is `ReactRenderOptions` without `heading`: a lone node has no composition title to draw. `heading` still controls it on `render`. Slack's `SlackRenderNodeOptions` omits `heading` for the same reason.

The options argument, and `context` inside it, is optional only when omitting it is sound. The SDK's own render context has no required field, so `{}` is a complete value and both may be left off; a pack that narrows the context with something mandatory makes them required for that binding rather than letting the surface fabricate a value missing fields its renderers will read.

`context` is typed by the runtime's `TRenderContext`, which is inferred from `styleAdapter` alone. A host that supplies no adapter and loads a pack that narrows its context, here a `chartsPack` whose renderers read a `ChartsRenderContext`, gets the SDK's `PrimitiveRenderContext` by inference, and a narrowed field in `context` is then an excess property. Name all three type parameters positionally to type it:

```ts
const runtime = createIsomerRuntime<unknown, ChartsRenderContext, ChartsFrameTheme>({
  packs: [chartsPack],
  frames: { charts: chartsFrame },
});

runtime.surfaces.react.render(composition, { context: { scheme: 'dark' } });
```

The first parameter is the host context views build with, the second the render context, the third the theme; [Runtime](runtime.md#typing-the-render-context) covers when each is worth naming.

The React surface imports `@elastic/isomer-sdk/react`, not `./html`, so that module does not load `react-dom/server`. The package entry still does: `createIsomerRuntime` always constructs both `react` and `html`, so it needs `react-dom`. `createCoreIsomerRuntime`, from `@elastic/isomer-runtime/core`, constructs `react`, `text`, `markdown`, and `slack` alone, and that entry loads no `react-dom`; a server adds `html` and `snapshot` to it from the `./html` and `./snapshot` entries ([API](api.md#adding-html-and-snapshot)). `react` is a required peer of this package and `react-dom` an optional one.

### Styled with no setup

In the browser, the React surface styles a render through the same adapter the `html` surface uses. When that adapter has `createLiveRenderContext`, as the one built from packs' `distillery` fields does, the surface asks it for a live context for `document`: resolving a class name writes its CSS to one `<style>` in the document head, shared by every render from that runtime. A render's own `context` keeps every field it sets, so a `context: { onEvent }` is still styled, and one with its own `resolveClassName` replaces the adapter's. On the server there is no document to write to, and a render gets only its own `context`; the `html` surface is what styles server output. The live context fills in only where a document exists, so server and client markup would differ. A host that hydrates server-rendered React passes a `context` on both sides that sets every field the live context supplies, at least `resolveClassName`.

A pack's stylesheet is scoped to the `.isomer` root, so a styled render without `wrapper` draws class names whose rules never match. In development, the surface warns once per runtime when a render that resolves class names has no `wrapper`.

For a shadow root, pass `context: runtime.surfaces.react.createLiveRenderContext?.(shadow)`, whose CSS goes to a `<style>` in that root; the method is absent when the runtime's adapter has no live context. [Embedding](embedding.md#rendering-react-into-the-shadow-root) shows the whole recipe.

## Slack renders a node as a message

`slack.renderNode` returns the same `{ text, blocks, assets }` as `render`, fitted to Slack's limits, and takes the same options minus `heading`. A picture node degrades to markdown unless `collectAssets` is set, exactly as it does in a composition, so a host that can upload passes the option on both paths:

```ts
const { blocks, assets } = runtime.surfaces.slack.renderNode(chart, {
  collectAssets: true,
});
```

Slack cannot resolve a relative link, so without a base one prints its label. A host whose content links to its own paths passes `baseUrl`, an absolute `http` or `https` URL, on either path, and each relative link resolves against it ([Relative links on Slack](../sdk/url-trust.md#relative-links-on-slack)).

`markdown.render` and `markdown.renderNode` take the same `baseUrl`. Markdown keeps a relative link as written, so it changes only what a renderer builds from it, such as a link to a route in the host's app that is left out without one ([Bases for Markdown](../sdk/url-trust.md#bases-for-markdown)).

## A snapshot stops at markup and a stylesheet

The `snapshot` surface renders a composition once, inside a [frame](frame.md), at a fixed size and one color scheme, with no scripts. It returns `{ element, html, css, width, height, heightMode, warnings }`, not image bytes. `heightMode` is `content` when the frame [sizes to content](frame.md#sizing-to-content) and no `height` was given, which tells an image backend to measure rather than take `height`, the frame's estimate; it is `fixed` otherwise. Rasterization is a separate capability a host opts into, and stopping at that boundary is what keeps this package isomorphic.

`element` is the same React tree the DOM gets, carrying class names, and `html` is that tree's static markup, rendered in the same call so the two cannot drift. A backend takes whichever it reads: takumi takes `html`, and one that lays out React elements takes `element`. `css` is the packs' stylesheet, which a rasterizer is handed the way a browser is handed a `<style>`. Its `light-dark(…)` values are already resolved to the render's scheme, because a snapshot is one static frame with no color scheme to resolve them against. Everything but `element` is plain data, so a host can cache `{ html, css, width, height }` or rasterize it in another process.

```ts
const { html, css, width, height, warnings } = runtime.surfaces.snapshot.render(composition, { theme: 'light' });
```

`anchors: true` renders node anchors into `element` and `html`, so a measured layout of either can be handed to the SDK's `checkLayout`.

`width` sets the page's width in place of the frame's `defaultWidth`. Each node is told the frame's [`contentWidth`](frame.md#what-a-frame-owns) for that page, the whole page when the frame states none, as it draws and as it is measured, so a primitive that lays itself out by width, such as a grid of panels, fills a wider page and reflows on a narrower one. The `html` surface takes the same from its own `width` option, the width the host lays the content out in: it states no size of its own, so without the option nodes are told none.

`renderPages(compositions, options?)` lays several compositions out as one document, `{ pages, css, width, height, heightMode, warnings }`: one `{ element, html }` page per composition against one stylesheet. A paged output such as a PDF needs that, and per-composition `render` calls cannot give it, because each collects only the CSS its own composition uses. Every page is the same size, the tallest estimate unless `height` is given (under a content frame, the backend measures and uses the tallest page), and the first composition's `theme` decides the palette unless `theme` is given. An empty list throws `EMPTY_PAGES`, and a body the frame rejects names its page, counted from 1. `warnings` on a paged result prefix each path with `pages[n].`.

`renderNode` on this surface takes only `frame`, `theme`, `anchors`, and `onValidationError`. Geometry is absent deliberately: a node drawn with no surround has nothing for a width or height to size. The result still reports one, the frame's `defaultWidth` and its estimate for a one-node body, and the node is told that whole width, since no surround takes any of it, so a rasterizer has a viewport to lay the node out in, and `heightMode` is the frame's `sizing`.

## Warnings are per surface

`validate` returns warnings alongside errors, and each warning names the surface it applies to. An empty surface matters to the host about to render it and is noise to the others, so narrow before showing:

```ts
import { warningsForSurface } from '@elastic/isomer-sdk';

const result = runtime.validate(composition);
const relevant = warningsForSurface(result, 'snapshot');
```

A node's `surfaces` allowlist accepts any surface-shaped name, so a composition written for a runtime that [registers a surface](#adding-a-surface) still validates on one that does not. A name the runtime does not know is a warning instead, at `body[2].surfaces`: `unknown surface "slak" on body[2]; this runtime renders: react, snapshot, text, markdown, slack`. A node's unknown names share one warning that lists each once. It concerns every render, so it is repeated once for each surface the runtime knows, and `warningsForSurface` returns it for any of them.

## A missing `snapshotHeight`

A node whose primitive declares no `metrics.snapshotHeight` measures as 0, and a frame that sums those heights sizes short. The finding is on the `snapshot` result, for the frame that render uses, so it carries `path` and `message` and no `surface`:

```ts
const { warnings } = runtime.surfaces.snapshot.render(composition, { frame: 'card' });
// [{ path: 'body[0]', message: 'body[0] type "kpi" declares no snapshotHeight metric and will be measured as 0, sizing the frame short' }]
```

`warnings` is empty when that frame's `estimateHeight` never calls `estimateSnapshotHeight`, when the caller passes `height`, which is the height the render uses, and when the frame [sizes to content](frame.md#sizing-to-content), whose estimate sizes nothing. `validate` reports nothing about the metric, so a runtime that also holds a fixed frame stays quiet on that frame's renders and on every other surface.

## CSS: one adapter, or a deliberate no-op

HTML rendering emits one `<style>` per document, from one adapter. A pack declares its Distillate `distillery`, or ships its own `styleAdapter`, so a host loading styled packs supplies nothing. A pack is also CSS-bearing when any primitive declares `collectStyles`. Construction throws if such a pack has no adapter at all, naming both the pack and the primitive.

A host composing a CSS-bearing pack to render only text or Slack still has to answer for that CSS. The escape hatch is a no-op adapter — explicit rather than accidental:

```ts
const runtime = createIsomerRuntime({
  packs: [cssBearingPack],
  styleAdapter: {
    createCollector: () => ({}),
    createRenderContext: () => ({}),
    renderStyles: () => '',
  },
});
```

A host adapter replaces the packs'.

## Two styled packs

Packs that each declare a `distillery` share one adapter. Each handle a renderer resolves is recorded by the distillery that owns it, nested inside another pack's container or not, and the stylesheet joins each distillery's rules in pack order:

```ts
createIsomerRuntime({
  packs: [slidesPack, chartsPack], // one adapter over both distilleries
});
```

A pack that declares neither field is styled by that adapter too, unless it declares `collectStyles`, which the Distillate adapter never runs: that throws `INCOMPATIBLE_STYLE_COLLECTOR`. A pack `styleAdapter` beside another pack's adapter or distillery throws `AMBIGUOUS_STYLE_ADAPTER`; pass `styleAdapter` on `createIsomerRuntime` to replace them all with one that serves every pack.

`styleCollector` is a second, independent check: if a pack declares one (naming the collector shape its `collectStyles` hooks expect) and the adapter the runtime runs creates a differently-tagged collector, construction throws `INCOMPATIBLE_STYLE_COLLECTOR` instead of corrupting the collector silently at render time. The fix is a `styleAdapter` every pack was written against.

## Choosing one

| The channel is… | Call |
| --- | --- |
| A React app | `react`, plus your own wrapper and CSS |
| Email, a report, a static page | `html` (inline the CSS for mail clients) |
| Slack | `slack`, then upload `assets` |
| An agent transcript or chat reply | `markdown` |
| A terminal, SMS, any low-capability host | `text` |
| An image or a PDF | `snapshot`, then a rasterizer |

## Adding a surface

A surface Isomer does not ship registers with `createCoreIsomerRuntime` from `@elastic/isomer-runtime/core`, beside `htmlSurface` and `snapshotSurface`. No SDK or runtime change is needed. Its `RuntimeSurfaceDefinition` is a [`SurfaceDefinition`](../sdk/dispatch.md#registered-surfaces) with the `create` that builds `runtime.surfaces[name]`:

```ts
import { createCoreIsomerRuntime, defineRuntimeSurface } from '@elastic/isomer-runtime/core';

const terminalSurface = defineRuntimeSurface({
  name: 'terminal',
  visibleAs: 'react',
  fallback: (node, { scope }) => scope.renderText(node),
  create: ({ dispatcher }) => ({
    render: (nodes: readonly PrimitiveNode[], columns: number) =>
      nodes.map((node) => dispatcher.renderOn('terminal', node, { columns }) ?? '').join('\n'),
  }),
});

const runtime = createCoreIsomerRuntime({ packs, surfaces: [terminalSurface] });
runtime.surfaces.terminal.render(composition.body, 80);
```

`defineRuntimeSurface` keeps the name a literal, so `runtime.surfaces.terminal` is typed. Nodes render on the surface by the dispatcher's rules: visibility, then `sanitize`, then a renderer, then `fallback`. A container's children get the same rules through `scope`. The rest of the runtime knows the name:

- **Validation.** A node's allowlist may name it without a warning, and a body that renders nothing on it warns as for a built-in surface. A node counts only when the surface shows it, by name or `visibleAs`, and draws its type, by a renderer or `fallback`; a container nothing draws hides its children.
- **Authoring.** Where the authoring schema shows an allowlist, its `enum` lists the surface beside the built-in ones, so an agent is steered to names this runtime renders.
- **`getCapabilities`.** It lists the surface, and `support` reports each primitive as `native` when a renderer draws it, `fallback` when only `fallback` does, and leaves the primitive out when neither does.
- **`rendererOverrides`.** An override can target it, and takes the place of the primitive's own renderer.

`html` is registered the same way, but it sets `wraps: 'react'`: nodes target the surface whose output it wraps, so its name is not one an allowlist can use. A definition named for a built-in surface, such as `snapshotSurface`, supplies only that surface's API. `createIsomerRuntime` registers `html`, and `snapshot` when it has frames, the same way.

## Surfaces and formats

A surface is what the runtime renders; a format is what a host ships. Every surface but `snapshot` is also a format. PNG, SVG, and PDF are formats no surface produces on its own: a host-side rasterizer writes them from a snapshot, so neither the SDK nor the runtime depends on one.

| Format | Surface | Package |
| --- | --- | --- |
| React element | `react` | `@elastic/isomer-runtime` |
| HTML | `html` | `@elastic/isomer-runtime` |
| Slack Block Kit | `slack` | `@elastic/isomer-runtime` |
| Markdown | `markdown` | `@elastic/isomer-runtime` |
| Plain text | `text` | `@elastic/isomer-runtime` |
| PNG, SVG, PDF | `snapshot` | `@elastic/isomer-runtime` and [`@elastic/isomer-image-takumi`](../image-takumi/index.md) |

`getCapabilities()` is the programmatic version of that table. `surfaces` lists what `runtime.surfaces` holds, `snapshot` only when the runtime was given frames. `formats` lists every surface but `snapshot`, then the formats the host registered with `createIsomerRuntime({ formats })`. Pass the rasterizer's own list rather than typing one, so a format is reported only when something writes it:

```ts
const takumi = createTakumiImageBackend({ fonts });
const runtime = createIsomerRuntime({ packs, frames, formats: takumi.formats });

runtime.getCapabilities().formats;
// ['react', 'html', 'text', 'markdown', 'slack', 'png', 'svg', 'pdf']
```

## Next

[Frame](frame.md) · [Runtime](runtime.md) · [API reference](api.md)
