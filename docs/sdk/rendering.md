# Rendering

The SDK owns the output shapes: what a whole composition looks like as text, markdown, Slack blocks, and HTML. [Dispatch](dispatch.md) gets a single node to its renderer; this layer wraps the body in whatever the format calls an envelope.

## Envelopes

Three of the four are small, and each takes a narrow dispatcher interface rather than the whole thing — a text envelope needs `renderText` and nothing else.

```ts
renderTextEnvelope(composition, dispatcher, { heading }); // title uppercased, subtitle, nodes, blank-line joined
renderMarkdownEnvelope(composition, dispatcher, { heading, baseUrl }); // # title, _subtitle_, nodes
renderSlackEnvelope(composition, dispatcher, { heading, text, collectAssets, baseUrl, nativeBlocks, nativeFallback });
```

`heading: false` leaves out the title and subtitle, and nothing else; the Slack envelope also leaves them out of its default fallback `text`. It defaults to `true`. The markdown envelope escapes the title and subtitle through `serializeMarkdown`, so they print as text. The Slack envelope sends the title as `plain_text` and the subtitle as `mrkdwn` with only `&`, `<` and `>` escaped, so `*`, `_` and `~` in a subtitle still format.

The Slack envelope does the most. It emits a `header` block for the title and a `context` block for the subtitle unless `heading` is `false` or the field is empty or only whitespace, then each node's blocks; fits each block to Slack's text, element-count, and image URL limits; enforces Slack's 50-block message budget; escapes the default fallback `text` as `mrkdwn` and clamps it to 4,000 characters; and returns only the asset requests whose placeholder block survived the budget — uploading files for elided blocks would be orphaned work. `baseUrl` is what relative links resolve against; without it they print their labels ([Relative links on Slack](url-trust.md#relative-links-on-slack)).

`SLACK_LIMITS` publishes the numbers a renderer has to respect: 50 blocks per message, 3,000 characters in a section, 10 fields per section, 10 elements per context block, 25 buttons in an actions block, 150 characters in a header, 75 in an option label or button.

## HTML

`renderHTMLWithDispatcher(composition, { dispatcher, validate, options, styleAdapter, enhancementDefinitions, defaultAriaLabel })` returns:

```ts
interface HTMLRenderResult {
  html: string;
  css: string;
  js: string;
  body: string;
  measurement: { html: number; css: number; js: number; total: number };
  validationErrors: ValidationError[];
}
```

`html` is the wrapper element plus content; `body` is the content alone; `css` is what the adapter emitted; `js` is the enhancement script as a function body over `root` (see [Enhancements](#enhancements)); `measurement` is the byte length of the markup, the stylesheet, the enhancement script as delivered, and their total, for a host that budgets payload size. Validation runs inside, per the caller's `onValidationError` mode, and the findings come back on the result as `validationErrors` (`{ path, message, nodeType?, code? }` each) rather than being thrown by default. Only findings on a composition the schema accepts are collected, such as a duplicate id or a newer `packVersions`: input the schema rejects, or that [the budget](composition.md#the-input-budget) refuses, throws `CompositionValidationError` in either mode, since nothing checked is left to draw.

`validate` defaults to `createCompositionValidator(dispatcher.definitions)`; pass one when validation needs options or a wider inventory. The render draws the `composition` its result carries, the copy it checked, and never reads its input again.

React content is shared with the React surface through one helper, so the two cannot diverge: an `h2` and a `p.sub` for the composition's title and subtitle when `heading` is not `false`, then the body nodes, inside a dispatcher context provider.

The wrapper differs in one place. `html` renders the body to a string first and hosts it in a `div`, so the document is `section.isomer > div > body`, with the optional `style` and `script` elements beside the `div`; the React surface's `wrapCompositionContent` places the content directly inside the `section`. Style `.isomer` descendants (`.isomer h2`, `.isomer .card`) rather than `.isomer >` children, and the same rules serve both surfaces.

## Style adapters

CSS is not the SDK's. A pack supplies an `HTMLStyleAdapter`, and the SDK calls it at fixed points in the pass:

| Hook                       | When                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `resolveOptions?`          | First — settles composition-dependent options, before anything reads them           |
| `createCollector`          | Once per render                                                                     |
| `collectWrapperStyles?`    | The `.isomer` / `.isomer.framed` / `.isomer.fluid` rules around the wrapper         |
| `collectViewStyles?`       | Per composition, with the dispatcher and the enhancement scope                      |
| `createRenderContext`      | Builds the context every `react` renderer is handed                                 |
| `collectAfterRender?`      | After the tree is rendered                                                          |
| `renderStyles`             | Emits the stylesheet                                                                |
| `createLiveRenderContext?` | Outside the pass: the context for live React renders into a document or shadow root |
| `getScriptText?`           | Emits the adapter's own script, a function body over `root`                         |

`createRenderContext` must return a complete context, because `TContext` is the pack's own type. The HTML surface never writes to it and hands renderers a view of it rather than a copy, so a frozen or class-instance context keeps its methods and private state. Whether renderers emit [node anchors](#node-anchors) during an HTML render is the surface's decision, whatever the context's `anchors` says. The HTML adapter's default `TContext` is `StyledRenderContext` (`resolveClassName`, `cssVarRef`). `PrimitiveRenderContext` itself is `enhancements`, `anchors`, and `onEvent`.

`StyledRenderContext<THandle>` takes the styling engine's handle type, `StyleHandle` by default, so an adapter typed `HTMLStyleAdapter<TNode, TCollector, StyledRenderContext<EngineHandle>>` receives its engine's handles in `resolveClassName` with no cast. `resolveClassName` is bivariant in its handles, so such a context still fits where the default `StyledRenderContext` is expected, such as the Studio's `createReactContext`.

A pack authored in [Distillate](https://elastic.github.io/distillate/) declares its distillery, `definePrimitivePack({ distillery })`, rather than an adapter. `createDistillateStyleAdapter(distilleries)` on `./html`, and on `./react` for a host that loads no `react-dom/server`, is the one adapter for every such pack: each handle a renderer resolves is recorded by the distillery whose registry owns its module, a handle none owns by the first, and the stylesheet joins each distillery's rules in order, a distillery listed twice once. Class names are readable names, since a compact name depends on the complete collected set. Every context one render makes carries the same `styleScopeOf` token, for a renderer that caches its output across the two passes. Its contexts, render and live, are `StyledRenderContext<THandle>`, where `THandle` is the distilleries' own handle, inferred from `PackDistillery<THandle>`; `THandle` is `DistilleryHandle` for distilleries typed by default. Its `createLiveRenderContext(root)` returns one context per root whose `resolveClassName` keeps a `<style>` in that root current, rewritten once per microtask as new handles resolve, with `light-dark(…)` left for the page to resolve; the runtime's `react` surface uses it for `document`.

A pack styled any other way puts its adapter on `definePrimitivePack({ styleAdapter })` so a host gets it without asking.

A primitive contributes CSS through `collectStyles(node, { styles, context })`. The adapter's `collectViewStyles` still walks the body via the dispatcher's positional `collectStyles(node, styles, context)`.

The wrapper hook is named for the wrapper rather than the frame. The document a snapshot is drawn inside is a [Frame](frame.md).

## Light and dark

On `react` and `html` a browser draws the pack's stylesheet, so color that varies by scheme is written once as `light-dark(…)`. It follows the wrapper's `color-scheme` for an explicit `light` or `dark` theme, and the page's under `auto` or any other value, including when the page changes scheme after the render. The `snapshot` surface resolves the same stylesheet to the frame's mode, and also hands each renderer the frame's palette for that mode as `env.theme`. Containers recurse with `scope.renderReact(child, context)`: the scope preserves that palette and snapshot visibility, including through deferred React components and fresh child contexts.

On `html`, a host that states a scheme tells every renderer: `context.scheme` is `options.scheme`, else `options.theme`, else the composition's `theme`. A renderer that bakes color into its output, such as a chart drawn on the server, draws that scheme's literals.

Under `auto`, and on `react`, a renderer is not told the scheme. The page alone knows it, at paint time, so a value decided while rendering would be a guess that goes stale when the page flips. A renderer that must draw static output there draws both schemes and pairs each differing color as `light-dark(…)`, as the charts pack does on Node (see its `env.dark`). Color that lives outside the stylesheet still follows the scheme, by leaving the browser's copy to CSS:

- **SVG paint.** Give the shape a presentation attribute and a class. Any class rule beats a presentation attribute, so a browser draws the rule's `light-dark(…)`. An image backend lifts an inline `<svg>` out of the document, so the stylesheet does not reach it and only the attribute is drawn. Take the attribute's literal from `env.theme` so the image matches the frame's mode, and fall back to the light literal where `env.theme` is absent:

  ```tsx
  react: (node, { theme }) => (
    <path d={node.path} className="series-1" fill={(theme ?? LIGHT).series[0]} />
  ),
  ```

  Do not write `var(--x, #fallback)` in the attribute. SVG parsers that do not implement custom properties drop the whole value, so the shape paints black.

- **Markup a library draws.** A chart library that renders SVG on the server writes `fill` and `stroke` from the palette the pack passed it, with no classes. The pack knows every literal it passed, so it can add a class per palette slot to the markup afterwards, or generate rules from the palette that match the attribute, such as `[fill='#5470c6'] { fill: light-dark(#5470c6, #8aa2e8) }`. Prefer classes that identify palette slots and scope the rules to the chart. Matching by attribute requires distinct light literals, unchanged attribute serialization, and no unrelated marks sharing those values; colors in inline styles need the inline-style recipe instead.

- **Inline styles.** An ordinary class rule cannot override an inline style. Write the literal from `env.theme` when it is present, which is on `snapshot`, and `light-dark(…)` otherwise.

- **Canvas or other output drawn in the browser.** Read the scheme as CSS resolved it, not from `[data-theme]` or `prefers-color-scheme`: a host can set `color-scheme` on any ancestor. Give an element inside the wrapper `color: light-dark(#000, #fff)`, or a pack token holding `light-dark(…)`, and draw from its computed `color`. Read it again when `prefers-color-scheme` changes or the host switches its scheme.

## Enhancements

A progressive enhancement is an id, optional `name` and `description` for host UI, a content gate, and usually a script. A render keeps the first definition of each requested id whose gate finds content in the composition, the same way on the `html` and React surfaces, so a composition with no table never ships the sort script. The host opts in by id, `enhancements: ['tableSort']`, or to every enhancement the loaded packs declare with `enhancements: true`, which a host that runs scripts can pass without listing each pack's ids: each is still gated by content. Absent, a render applies none, since only the host knows whether it runs scripts. The HTML render resolves the request once for every pack: the set reaches every renderer as `context.enhancements`, in place of anything the adapter's context holds, and each resolved enhancement's script is emitted once, after the adapter's `getScriptText`. A set rather than a field per feature, so adding one costs no plumbing:

```ts
context.enhancements?.has('tableSort');
```

The baseline — empty or absent — has to answer the question on its own. An enhancement improves an answer that already works without it.

### Who runs the script

Every script, whether an enhancement's or the adapter's `getScriptText`, is a function body with `root`, the render's `.isomer` section, in scope. The `scripts` option decides who binds `root` and runs it:

| `scripts`              | `html` carries                                                               | The host                                                                |
| ---------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `'embedded'` (default) | A `<script>` that binds `root` to its parent section when the page parses it | Does nothing, or calls `mountHtml(container, html)` to insert it        |
| `'host'`               | No `<script>`                                                                | Calls `runEnhancementScript(result.js, section)` after inserting `html` |

`'embedded'` only works where the browser runs the `<script>` in light DOM. `innerHTML` and React never execute a `<script>`, so a light-DOM host that inserts `html` itself calls `mountHtml(container, html)` from `./react` instead: it sets `container`'s content and recreates the render's own `<script>`, which then runs once. Inside a shadow root a script that did run would find `document.currentScript` `null`, so shadow-root hosts use `'host'`. `result.js` is the same body in both modes and runs only through `runEnhancementScript`, never as a `<script>` of its own.

Inline text cannot close its element. CSS escapes `</style` while preserving string values and HTML-style wrappers. JavaScript embedding parses scripts containing `</script` or `<!--`, preserves strings and regular expressions, converts HTML-style comments to line comments, and reconstructs affected tagged-template objects with their original raw and cooked values, frozen arrays, and per-site identity. Embedded scripts need no `eval`. `css: 'separate'` and `scripts: 'host'` return the text unchanged, and measurement counts inline text as emitted.

The mismatches that can be detected are reported. An embedded script that runs without a root warns. `runEnhancementScript` throws `ENHANCEMENT_ROOT_MISSING` when it is given no section, and warns when the section also carries an embedded script, which in light DOM would run every enhancement twice. An embedded script inserted with `innerHTML` rather than `mountHtml` never runs at all, so nothing can report it.

`runEnhancementScript`, from `./react`, compiles with `new Function`, so a strict Content-Security-Policy must allow `'unsafe-eval'`. A host that cannot should render with `'embedded'` into light DOM.

An enhancement the host drives itself, rather than one that ships behavior in the page, has no `script`.

## Node anchors

Runtime code that acts on a rendered node, such as a host stepping through a slide's parts, finds its element through a node anchor: `data-isomer-node` on the node's root element, set to the node's type, escaped so HTML parsing leaves it unchanged (a plain identifier is unchanged).

When a `react` renderer returns a single host element, such as `<ol>…</ol>`, that does not set `data-isomer-node` itself, the dispatcher adds the anchor to it, on the `react` and `snapshot` surfaces and on a registered surface that reuses `react`. A renderer that returns anything else (a component element, a fragment, an array, or a string) gets no anchor from the dispatcher, so it spreads `nodeAnchor(context, node)` on the element it wants anchored:

```tsx
react: (node, { context }) => <Steps {...nodeAnchor(context, node)} items={node.items} />,
```

`Steps` must forward `data-isomer-node` to its root element.

A renderer that already spreads `nodeAnchor` on its root keeps exactly that anchor.

Anchors render only when something needs them, so a render nobody acts on carries none. During an HTML render the surface decides, for the whole synchronous render and without touching the render context: anchors are on when a resolved enhancement declares `anchors: true`, or when a test passes the `anchors: true` render option, and off otherwise, whatever the context's `anchors` says. `anchors: false` cannot turn off anchors an enhancement needs. Outside an HTML render, on the React and `snapshot` surfaces, the context's own `anchors` decides: a React host turns them on with `withNodeAnchors(context)` or `anchors: true` on the context it passes, or by passing the runtime's React surface an enhancement that declares `anchors: true`; the runtime's `snapshot` surface takes an `anchors: true` render option.

`findNodeElementPairs(root, composition.body, walk)`, from `./react`, lists each `react`-visible node, pre-order, with its element, so a node object used twice pairs twice. The k-th node of a type, walked pre-order, is the k-th element anchored with that type in document order. `root` holds one render. A type whose counts disagree, for instance because one of its nodes rendered nothing, is left out, so the caller falls back to its baseline. For the pairing to hold, a container draws its `children` in the order its definition returns them, and anything a renderer draws that is not one of its `children` renders with `withoutAnchors(context)`. It returns a view of the context, not a copy, so methods, getters, private state, and `instanceof` keep working; anchors are off for that subtree, and the mark survives contexts derived from it by spreading.

## Checking a layout

`checkLayout(layout, composition.body, walk, surface)` reports where nodes run past the room their container gives them or land on each other, from a measured render with anchors on. `layout` is a `LayoutBox` tree: canvas `x`, `y`, `width`, and `height`, an optional `scale`, text `runs`, `attributes`, and `children`. It is declared by shape, so the takumi backend's `measure` produces one, and `measureDom(root)`, from `./react`, produces one from a browser's DOM: each element's `getBoundingClientRect` measured from `root`'s top left, its text runs' client rects, and its attributes other than `class`, `id`, and `style`. An HTML element's `scale` is its drawn size over its layout size, so a rotated one reads as scaled and nothing inside it is checked. An SVG element has no layout size, so it is never scaled and the inside of a transformed SVG subtree is still checked. `measureDom` needs a real layout engine; under jsdom every box is empty. Boxes pair with nodes by the same rule as `findNodeElementPairs`. `surface` is the one the layout was rendered on, `snapshot` for an image or `react` for the DOM, which decides the top-level nodes it drew; nested nodes follow `react` either way.

Each `LayoutFinding` is `{ kind, path, type, with?, by }`, with `path` in validation's form. The rules know nothing about any pack:

- A node's room is the box of its nearest anchored ancestor, or of an element inside it that spreads `layoutRoom(context)`, such as a frame's body, or the whole canvas at the top level. `layoutRoom` sets `data-isomer-room` (`LAYOUT_ROOM_ATTRIBUTE`) whenever `nodeAnchor` would render; it bounds the nodes nested in it, not its own node's content. An anchored box whose type is left out still counts as a room and bounds its parent's content. `overflow` is its element boxes past that room; its text runs are left out, because glyphs overhang a tight line height.
- `overlap` is text or childless boxes shared by two siblings under the same room, `by` the shortest distance along one axis that would clear them, which for one inside the other is more than their shared width. A node is never compared with the nodes nested in it.
- A scaled box is one opaque box, and nothing inside it is checked. One pixel of spill is tolerated.

Findings are advice, not validation errors, and no surface runs the check: an overlap may be intended, and the agent or author reading them decides. `overflow: hidden` is not visible to it, and a container's inner region is only a room when the renderer marks it with `layoutRoom`. A pack whose nodes render no anchors gets no findings, and a type whose counts disagree is not reported, as with `findNodeElementPairs`. Findings belong to the engine that measured the layout: the same composition can fit in a browser and overflow in takumi.

## Slack

How the Slack envelope fits a payload, and the builders and checks a `slack` renderer uses, are on [Slack](slack.md).

## Formatting helpers

`./markdown` publishes the `md` builder and `serializeMarkdown`, both printed through one GFM serializer that escapes each value where it lands and prints `-` bullets, `_` emphasis, `**` strong, and tables whose columns are not padded to align; `markdownContentToText` reads the same content as plain text for a `text` renderer: emphasis, strikethrough, and code marks dropped, a link as `label (url)` (once when the label is the URL, and as its label alone when the URL policy blocks it), an image as its alt text, list items behind `-` or their number, quotes behind `>`, and table rows at the header's width, as React has them, with cells joined by ` | `. `./slack` publishes the mrkdwn escaping and clamping. The structured-value formatters live on the root entry, since every surface needs them. `./text` publishes no formatters: line width, trend glyphs, and threshold copy are editorial choices a pack makes, not contract.

## Splitting authored Markdown at host elements

A host that lets a model embed its own elements in Markdown, such as `<render_attachment id="…" />`, replaces each with content of its own. Cutting the raw string at each tag breaks the Markdown around it: a list restarts, emphasis is left open, a table splits, and a tag inside a code sample is taken for a real one. `splitAuthoredMarkdown(source, { elements })` parses the source once, within the parse budget `md.authored` uses, and returns it in order as `markdown` segments (`content`, sanitized as `md.authored` sanitizes, and the `source` it was built from) and `element` segments (`name`, and `attributes` as written, keyed by lower-cased name).

```ts
splitAuthoredMarkdown('Here is the note: <render_attachment id="a1" /> Anything else?', {
  elements: ['render_attachment'],
});
// markdown 'Here is the note:', element { id: 'a1' }, markdown 'Anything else?'
```

Each tag is found by the grammar of a CommonMark raw HTML open tag on one line, with `_` allowed in the name, and swapped for a placeholder before the parse, so the parser's own grammar decides what the tag is. The placeholder keeps the tag's `<` and `>` as its edges, so emphasis around a tag reads as it did, and tags written identically share one placeholder, so a reference label holding a tag still matches a definition holding the same. A placeholder in text is a tag. One anywhere else is not: in a code span or block, a raw HTML block or comment, a link destination or title, an image's alt text, or a footnote definition, or escaped with `\` or written with entities, the tag stays text.

- A tag directly in a top-level paragraph splits the paragraph in place, so a tag alone on its line splits the text around it.
- A tag inside a list, table, quote, heading, link label, or emphasis is removed from that block, and its element follows the whole top-level block, so a list keeps its numbering and a table its rows.
- A block that held a tag is printed from its parse by the GFM serializer, so it means what the source meant but is written in the serializer's style (`_` emphasis, `-` bullets, fenced code). Emphasis, a link, a heading, or a paragraph the tag leaves empty is dropped; a list item left empty is kept, so the items after it keep their numbers, in Markdown and in the Slack renderer alike. Split text that would open another block is escaped.
- Each `markdown` segment is a document of its own. A link or image reference whose definition is in another segment has that definition copied ahead of it, the first definition of the label winning as it did in the source. Footnote definitions stay where they were written, so a footnote cited from another segment prints as its label.
- Names match case-insensitively and whole, and the element carries the name as listed. Attribute names are lower-cased, the first of a repeated name wins, a bare attribute is `''`, and values are as written: entities are not decoded, and an unquoted value keeps a trailing `/` (`path=/api/>` is `/api/`), as in HTML. A quoted value stays on one line and holds no backtick, so a code span opened before the tag still closes where CommonMark closes it.
- Whitespace-only `markdown` segments are dropped. With no tag in the source, the result is one segment built by `md.authored` from the source as written. The private-use characters U+E000 and U+E001 are reserved for the placeholders: in the source, literal or as a character reference, they become U+FFFD.
- Past the parse budget (measured on the source as written, tags included), at the parser's recursion limit, or with blocks nested more than 64 levels deep, the source is cut at each tag and every piece degrades to inert text, as `md.authored` degrades; with no parse to say otherwise, a tag inside code is cut there too.

`md.authored(segment.source)` rebuilds a parsed segment's `content`, so a host whose composition nodes hold strings can store `source` instead.

## Next

[Slack](slack.md) · [Dispatch](dispatch.md) · [Frame](frame.md)
