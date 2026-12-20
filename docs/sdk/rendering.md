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

The Slack envelope does the most. It emits a `header` block for the title and a `context` block for the subtitle unless `heading` is `false`, then each node's blocks; fits each block to Slack's text, element-count, and image URL limits; enforces Slack's 50-block message budget; escapes the default fallback `text` as `mrkdwn` and clamps it to 4,000 characters; and returns only the asset requests whose placeholder block survived the budget — uploading files for elided blocks would be orphaned work. `baseUrl` is what relative links resolve against; without it they print their labels ([Relative links on Slack](url-trust.md#relative-links-on-slack)).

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

Runtime code that acts on a rendered node, such as a host stepping through a slide's parts, finds its element through a node anchor. A `react` renderer spreads `nodeAnchor(context, node)` on its root element, which sets `data-isomer-node` to the node's type, escaped so HTML parsing leaves it unchanged (a plain identifier is unchanged):

```tsx
react: (node, { context }) => <ol {...nodeAnchor(context, node)}>…</ol>,
```

Anchors render only when something needs them, so a render nobody acts on carries none. During an HTML render the surface decides, for the whole synchronous render and without touching the render context: anchors are on when a resolved enhancement declares `anchors: true`, or when a test passes the `anchors: true` render option, and off otherwise, whatever the context's `anchors` says. `anchors: false` cannot turn off anchors an enhancement needs. Outside an HTML render, on the React and `snapshot` surfaces, the context's own `anchors` decides: a React host turns them on with `withNodeAnchors(context)` or `anchors: true` on the context it passes, or by passing the runtime's React surface an enhancement that declares `anchors: true`; the runtime's `snapshot` surface takes an `anchors: true` render option.

`findNodeElementPairs(root, composition.body, walk)`, from `./react`, lists each `react`-visible node, pre-order, with its element, so a node object used twice pairs twice. The k-th node of a type, walked pre-order, is the k-th element anchored with that type in document order. `root` holds one render. A type whose counts disagree, for instance because one of its nodes rendered nothing, is left out, so the caller falls back to its baseline. For the pairing to hold, a container draws its `children` in the order its definition returns them, and anything a renderer draws that is not one of its `children` renders with `withoutAnchors(context)`. It returns a view of the context, not a copy, so methods, getters, private state, and `instanceof` keep working; anchors are off for that subtree, and the mark survives contexts derived from it by spreading.

## Checking a layout

`checkLayout(layout, composition.body, walk, surface)` reports where nodes run past the room their container gives them or land on each other, from a measured render with anchors on. `layout` is a `LayoutBox` tree: canvas `x`, `y`, `width`, and `height`, an optional `scale`, text `runs`, `attributes`, and `children`. It is declared by shape, so the takumi backend's `measure` produces one, and `measureDom(root)`, from `./react`, produces one from a browser's DOM: each element's `getBoundingClientRect` measured from `root`'s top left, its text runs' client rects, and its attributes other than `class`, `id`, and `style`. An HTML element's `scale` is its drawn size over its layout size, so a rotated one reads as scaled and nothing inside it is checked. An SVG element has no layout size, so it is never scaled and the inside of a transformed SVG subtree is still checked. `measureDom` needs a real layout engine; under jsdom every box is empty. Boxes pair with nodes by the same rule as `findNodeElementPairs`. `surface` is the one the layout was rendered on, `snapshot` for an image or `react` for the DOM, which decides the top-level nodes it drew; nested nodes follow `react` either way.

Each `LayoutFinding` is `{ kind, path, type, with?, by }`, with `path` in validation's form. The rules know nothing about any pack:

- A node's room is the box of its nearest anchored ancestor, or of an element inside it that spreads `layoutRoom(context)`, such as a frame's body, or the whole canvas at the top level. `layoutRoom` sets `data-isomer-room` (`LAYOUT_ROOM_ATTRIBUTE`) whenever `nodeAnchor` would render; it bounds the nodes nested in it, not its own node's content. An anchored box whose type is left out still counts as a room and bounds its parent's content. `overflow` is its element boxes past that room; its text runs are left out, because glyphs overhang a tight line height.
- `overlap` is text or childless boxes shared by two siblings under the same room, `by` the shortest distance along one axis that would clear them, which for one inside the other is more than their shared width. A node is never compared with the nodes nested in it.
- A scaled box is one opaque box, and nothing inside it is checked. One pixel of spill is tolerated.

Findings are advice, not validation errors, and no surface runs the check: an overlap may be intended, and the agent or author reading them decides. `overflow: hidden` is not visible to it, and a container's inner region is only a room when the renderer marks it with `layoutRoom`. A pack whose renderers spread no anchors gets no findings, and a type whose counts disagree is not reported, as with `findNodeElementPairs`. Findings belong to the engine that measured the layout: the same composition can fit in a browser and overflow in takumi.

## How Slack output is fitted

`renderSlackEnvelope` always returns a postable payload, fitting the rendered blocks to Slack's limits (`SLACK_LIMITS`) in a fixed order:

1. **Block fitting.** Every block a renderer returns is fitted on its own:
   - An image whose `image_url` is past `imageUrlChars` leaves its alt text: an `image` block becomes a `context` block holding it, a context image element a `mrkdwn` element, and a section's image accessory is dropped, its alt text following in a `context` block.
   - Each Slack-limited text is cut to its `SLACK_LIMITS` entry, keeping the leading text, cut at a grapheme boundary, and ending in `…`: header, section text and fields, context elements, image and video titles, video description and `author_name`, image alt text, button text, select placeholders, and option and option-group labels. A `mrkdwn` text is never cut inside a `<…>` link or mention or an entity; formatting marks are left as they fall, and Slack prints an unclosed one as written. An option's `value` is cut to `optionValueChars`, a button's to `buttonValueChars`, and an `action_id` to `actionIdChars`, with no `…`, since a host reads them back; a button's or overflow option's `url` past `urlChars` is dropped rather than cut.
   - A `data_visualization` block's `title` is cut to `dataVisualizationTitleChars` and its axis labels to `dataVisualizationAxisLabelChars`. Its other labels are matched across the chart, so none is cut: a chart past any other `dataVisualization*` limit, or breaking a rule Slack states for the block, is replaced by its fallback ([Blocks with a fallback](#blocks-with-a-fallback)).
   - A `data_table` block's empty `raw_text` cells, which Slack rejects, show `—`. One that still breaks a rule Slack states for the block, such as rows of different lengths or a `rich_text` header cell, is replaced by its fallback.
   - A menu keeps its first `optionsPerSelect` options, `optionsPerChoice` for radio buttons and checkboxes, or `optionsPerOverflow` for an overflow menu; a grouped select keeps its first `optionGroupsPerSelect` groups and the first `optionsPerSelect` options of each. An initial option becomes the emitted option of its (cut) value, or is dropped when none is emitted, as `initial_options` is when none remain.
   - In a `rich_text` block, a section, quote, or preformatted element past `sectionTextChars` splits into adjacent elements of its type with nothing added between them, so its text is kept whole. A link or tag within that length stays whole; anything longer splits at grapheme boundaries (a grapheme past the length at code points) into inlines of its own type and style, so a long link becomes adjacent links to the same URL whose labels, or the URL where it has none, run on, and a long tag adjacent tags of its color. A list is left as is, and table cell text is not clamped.
2. **Table limits.** Slack counts table cell characters across the whole message, not per block, so tables that individually fit can still push the message over. In document order, a table is kept if it has between one and `tableRows` rows, each with between one and `tableColumns` cells, and its cells fit what the tables kept before it left of `tableCellCharsPerMessage`. A `data_table` is kept if its cells fit what is left of `dataTableCellCharsPerMessage`. Slack does not say whether the two blocks share a budget, so every kept table and `data_table` spends one, and a `data_table` past it gives way to its fallback ([Blocks with a fallback](#blocks-with-a-fallback)), which is fitted as in step 1, counted toward its types' counts per message where the `data_table` was in document order, and then held to these table limits. The envelope never turns a `table` into a `data_table`: a renderer chooses one. Any other table is replaced by one `rich_text` block, and no cell is clamped. In a kept table, a `raw_text` cell with empty text, which Slack rejects, shows `—`, counted toward the budget. Each row prints its columns, to the wider of the header and the row, as `heading: cell`, the heading bold with its own styles, and a blank section parts the rows. A cell keeps its inlines, styles, sections, lists, quotes, and preformatted blocks as separate elements, and a list keeps its items as the cell gave them; a blank heading leaves its cell alone, a heading that is not one section prints its blocks, bold, above the cell. A table whose rows past the header have no cells prints its headings, and one with nothing to print, such as a table with no rows, is dropped. An empty row, or an empty element in a cell, prints nothing. A section ends its line before the next one unless its rendered text already ends in a line terminator. A section, quote, or preformatted element past `sectionTextChars` splits into adjacent elements of its type with nothing added between them. A link or tag within that length stays whole; anything longer splits at grapheme boundaries (a grapheme past the length at code points) into inlines of its own type and style, so a long link becomes adjacent links to the same URL whose labels, or the URL where it has none, run on, and a long tag adjacent tags of its color.
3. **Count limits.** The envelope arranges nothing: the blocks stay in the order and shape the renderers returned, with no divider, spacer, or merged section added. Then a `context` block past `contextElements`, an `actions` block past `buttonsPerActions`, and a section past `fieldsPerSection` fields split into consecutive blocks of the same type, with nothing between them; only the first keeps the `block_id`, and a section's text and accessory stay on it.
4. **Block budget.** If the blocks still count past `blocksPerMessage`, layouts are listed in reading order, from the last back, until they fit ([Side by side on Slack](#side-by-side-on-slack)); past it still, the remainder is truncated and replaced with a trailing context block noting how many were elided.

`assets` is filtered to the requests whose placeholder block survived step 4 — a block `enforceBlockBudget` elides is never posted, so uploading its file would be wasted, orphaned work.

A block from `unmodeledSlackBlock`, or of a type Isomer does not model, skips steps 1 to 3 and counts as one block in step 4. Slack counts the same way: `blocksPerMessage` limits top-level blocks, and blocks nested inside one, such as a `container`'s `child_blocks`, do not count toward it. A `layout` is the exception: Slack counts its label and every block nested in it, so it counts 1, plus every block in its items at any depth, plus each block of its `fallback`, which Slack does not say whether it counts.

A `container` goes through every step with its children:

- Step 1 cuts its `title` to `containerTitleChars` and its `subtitle` to `containerSubtitleChars`, splits a `rich_text_title` element past `sectionTextChars` as in any `rich_text` block, drops an `icon` whose URL is past `imageUrlChars`, cuts the icon's alt text, and fits each child as a block of its own.
- Step 2 counts the cells of its tables toward the message in document order, with the tables around it.
- Step 3 splits blocks within its children, never across its edge.
- Step 4 counts it as one block, however many children it holds.

A container nested in another is unwrapped into its parent, since Slack rejects one. A container any step leaves with no children, or more than `containerChildBlocks`, is unwrapped too: its title becomes a `header` (or its `rich_text_title` a `rich_text` block), its subtitle a `context` block, followed by its children.

A `layout` goes through every step with its items, each item holding one block at every step ([Side by side on Slack](#side-by-side-on-slack)).

### Blocks with a fallback

Some blocks Slack rejects in some places: a `data_visualization` or `data_table` inside a `container`, a `data_visualization` past `dataVisualizationsPerMessage` in a message, a `data_table` past what is left of the message's cell budget, or any block past a limit fitting cannot meet. A renderer attaches what should stand in for such a block with `slackWithFallback(block, fallback)`, where `fallback` is blocks that say the same another way, such as a table. A `data_visualization` block draws a bar, area, line or pie chart from labelled numbers:

```ts
import { md } from '@elastic/isomer-sdk/markdown';
import {
  markdownContentToEnvelopeBlocks,
  slackWithFallback,
} from '@elastic/isomer-sdk/slack';

slack: (node) => [
  slackWithFallback(
    {
      type: 'data_visualization',
      title: node.title,
      chart: { type: 'pie', segments: node.slices },
    },
    markdownContentToEnvelopeBlocks([md.table(header, rows)])
  ),
],
```

The envelope swaps the fallback in, fitted like any other block:

- in step 1, for a block of any type that still breaks a limit of its own once fitted, as `slackLimitProblems` reports it;
- for a block of a type Slack rejects inside a `container`, wherever it lands in one;
- before step 2, for every top-level block past its type's count per message, in document order;
- in step 2, for a `data_table` past what is left of the message's cell budget.

A block of a type with such a rule that carries no fallback stands down to a stand-in: a `data_visualization` to its title as a section, a `data_table` to a `table` of its cells, a `raw_number` as its text. Only Isomer's rule for a block's type decides where it is accepted: a block from `unmodeledSlackBlock`, or of a type with no rule, skips fitting and passes through with its fallback unused, unless `nativeBlocks` is `false`.

With `collectAssets`, the dispatcher calls an asset type's `slack` renderer before it takes the picture ([Slack in Dispatch](dispatch.md#slack-three-behaviours-the-other-surfaces-do-not-have)). When it returns a block that carries a fallback, such as a native chart, its blocks win and the picture becomes the fallback of each such block; when none does, as for a renderer that returns its Markdown blocks alone, the node is its picture. The picture's upload request reaches `assets` only if the picture is posted.

The fallback is held under a `Symbol.for` key, so it never reaches the JSON sent to Slack. The envelope drops it once it has placed every block, so the `blocks` it returns are plain JSON values that compare with `toEqual`, and a host cannot swap the fallbacks in later.

`nativeBlocks: false` is how a host recovers when Slack refuses a message, for instance a workspace or client that does not accept a `data_visualization` or `data_table` yet. Every block that carries a fallback, at any depth, including inside a `container` or a `layout`'s items, is replaced by its fallback before step 1, so the payload holds no block Slack might refuse. A block with no fallback is unchanged. With `collectAssets`, a picture fallback that is now posted has its upload request in `assets`, as any picture does. It defaults to `true`.

A host need not render twice to recover. When a posted block carries a fallback, the result's `withoutNativeBlocks` holds the `blocks` and `assets` that `nativeBlocks: false` renders, from the same render; the host posts them with the same `text` when Slack refuses the message. It is absent when that render would post the same blocks, as when no posted block carries a fallback because fitting has already swapped in the fallback of each block that carried one, and with `nativeBlocks: false`.

`nativeFallback` chooses what a node's native block falls back to. `table`, the default, is the fallback its renderer attached, such as a chart's table, or its picture with `collectAssets`. `summary` is nothing, so the node's other blocks, such as a chart's sentences, are all that stands in for it. `none` is nothing too, and with `nativeBlocks: false` the node's other blocks go as well, so the node posts nothing. The dispatcher applies it to each node's blocks, children included, so a pack's renderer attaches one fallback and never reads it.

The Slack surface renders one `chat.postMessage` payload. A host that sends the blocks elsewhere, such as to `views.publish` or a modal, checks them against that destination's rules: Slack rejects a `data_visualization` or `data_table` outside messages and Home tabs.

### Checking a Slack payload

`slackLimitProblems({ text, blocks })` lists where a payload breaks `SLACK_LIMITS`, one message per problem naming the block path, and is empty when Slack would accept it. For a `data_table` it reports Slack's rules too: a caption, 2 to `dataTableRows` rows of one length, no `rich_text` header cell, a finite `raw_number`, a whole-number `page_size` from 1 to `dataTablePageSize`, a `row_header_column_index` within the row, cells past `dataTableCellCharsPerMessage` across the message's `data_table` blocks, and one inside a container. For a `layout` it reports 1 to `layoutRows` rows of 1 to `layoutRowItems` items, an item with no block or holding a layout, more than one `carousel`, `data_table` or `data_visualization` in a row, a `data_visualization` with half its row's weight or less, a container and layout nested three levels deep, a `fallback` block Slack does not accept there, and counts the message's blocks as step 4 does. It also reports a block wrapped in `unmodeledSlackBlock` whose type Isomer models. It cannot check a block of a type Isomer does not model; `unmodeledSlackBlockTypes(blocks)` names those types, a container's children included. The SDK's envelope tests hold every payload they render to it, and `isomer-studio check` runs it on each example's Slack output.

`slackBlockKitBuilderUrl(blocks)` returns a link that opens the blocks as a message in Slack's Block Kit Builder. The blocks travel in the URL's fragment, so they never reach a server, but the link holds the whole message, so a host logs it only outside production. Studio's Slack source view links to it.

## Titled sections on Slack

A primitive that groups its body under a title, such as an "Impact" or "Hypotheses" section, renders on Slack through `slackContainer`, which builds a Block Kit `container`:

```ts
import { slackContainer } from '@elastic/isomer-sdk/slack';

slack: (node, { collector, scope }) =>
  slackContainer(
    node.title,
    node.children.flatMap((child) => scope.renderSlack(child, collector)),
    { is_collapsible: node.collapsible, fallbackLevel: 3 }
  ),
```

The options are the container's own optional fields, `subtitle`, `icon`, `width`, `is_collapsible`, `default_collapsed`, `has_header_divider`, and `block_id`, plus `fallbackLevel`. The title is collapsed to one line and cut to `containerTitleChars`. When the body renders to no blocks, or to more than `containerChildBlocks`, the section falls back to a `header` at `fallbackLevel` followed by the blocks. A container among the children, such as a nested section's, is unwrapped into this one, since Slack does not accept a container inside another.

## Side by side on Slack

Slack's [`layout`](https://docs.slack.dev/reference/block-kit/blocks/layout-block/) block places up to 3 items side by side in each of up to 5 rows, each item one block, stacked on mobile. Unlike a `container`, it holds a `data_visualization` or `data_table`. `slackLayout` builds layouts from rows of cells, each cell the blocks one node rendered to:

```ts
import { slackLayout } from '@elastic/isomer-sdk/slack';

slack: (node, { collector, scope }) =>
  slackLayout(
    node.title,
    node.rows.map((row) =>
      row.map((panel) => ({
        title: panel.title,
        blocks: scope.renderSlack(panel.node, collector),
      }))
    ),
    { fallbackLevel: 4 }
  ),
```

A cell becomes one item: its one block, a `container` under its title holding its blocks, or its title alone as a `header`. Its `width`, `narrow`, `standard` or `wide`, weighs its share of the row 1, 2 or 3. A cell holding a `data_visualization` or `data_table`, which a container cannot hold, takes a row of its own, its other blocks as one item beside that block, made `wide`; where its title is the block's own title or caption and it holds nothing else, the block is the item alone. A row holding a cell that cannot become items, such as one with several blocks and no title, or two charts, is listed in reading order between layouts instead, each cell's title a `header` at `fallbackLevel`. The options are the layout's `block_id`, `is_label_visible` and `grid_lines`, plus `fallbackLevel`. The label is what Slack shows above the layout only with `is_label_visible`, and is cut to `layoutLabelChars`.

The envelope fits a layout, whoever built it, so it stays postable:

- Step 1 fits each item's block as a top-level block, then splits a row past `layoutRowItems`, or holding a second `carousel`, `data_table` or `data_visualization`, into the next row. A `data_visualization` with half its row's weight or less is made `wide`, and the other items `narrow` if it still has too little. A layout past `layoutRows` rows continues in another; only the first keeps the `block_id` and shows the label.
- Slack accepts a `container` and a `layout` nested in each other two levels deep at most, and neither directly in one of its own type, so a layout holding a container inside a container, and one inside a container inside a layout, are listed in their parent.
- A `data_visualization` in an item counts toward `dataVisualizationsPerMessage` and a table toward the cell budget in document order, as at the top level, so a chart past the count is its fallback in its item.
- Where an item can no longer be one block, as for a container past `containerChildBlocks` or a chart whose fallback is several blocks, the layout is listed: its label as a bold section where it is shown, then each item's blocks in reading order.
- Last, the envelope fills the layout's `fallback`, the blocks a client that cannot draw a layout shows in its place, from what the layout holds, fitted and counted toward the cell budget: a container as its title and children, a block that carries a fallback as its fallback, and only the blocks Slack accepts there, so `actions` are left out. A picture the fallback shows is in `assets`. A `fallback` the renderer set is fitted and kept.

`nativeBlocks: false` keeps layouts, with each native block in them replaced by its fallback.

## Slack blocks Isomer does not model yet

Slack adds Block Kit blocks faster than Isomer releases. `SlackBlock` covers the blocks Isomer models. A `slack` renderer returns any other block through `unmodeledSlackBlock`, a bridge until Isomer models it:

```ts
import { unmodeledSlackBlock } from '@elastic/isomer-sdk/slack';

// elastic/isomer#123
interface SlackCarouselBlock {
  type: 'carousel';
  elements: SlackCardBlock[];
}

slack: (node) =>
  unmodeledSlackBlock<SlackCarouselBlock>({
    type: 'carousel',
    elements: node.items.map(card),
  }),
```

The type argument is optional. With it, the block's fields are checked against an interface the pack writes from Slack's reference page for the block.

What Isomer does with the block:

- The envelope passes it through exactly as built and counts it as one block toward `blocksPerMessage`. It fits nothing inside it, so a field past a Slack limit makes Slack reject the whole message. Keep its content within the limits on Slack's reference page.
- The notification `text` comes from the text render, so it carries the node even on a client that cannot draw the block.
- Studio's Slack preview warns that the block's limits are not checked and that the preview may not draw it. Check the message in Block Kit Builder.

When Isomer models the type, the pack hears about it before Slack does:

- A call with a literal `type` still compiles, marked deprecated, and the deprecation says to return the block without `unmodeledSlackBlock`. Unwrapped, it is Isomer's own block type and the envelope fits it.
- When `type` is not a literal, or the pack is not type-checked, the conformance case `wraps only Slack blocks Isomer does not model` fails, and `isomer-studio check` reports the block.
- A wrapped block is never fitted, even one whose type Isomer models, so a stale wrapper costs fitting and nothing else.

`isModeledSlackBlockType(type)` says whether Isomer models a type, and `isUnmodeledSlackBlock(block)` whether a block came from `unmodeledSlackBlock`.

### Asking Isomer to model a block

Every `unmodeledSlackBlock` call has an issue asking Isomer to model its block, so the bridge has an end. Before adding one:

1. Check that Isomer does not model the type already: `isModeledSlackBlockType('carousel')`, or the `SlackBlock` union in the version the pack depends on. If a newer version models it, upgrade instead.
2. Look for an open issue: `gh issue list -R elastic/isomer --state open --search "carousel in:title"`.
3. If there is none, open one from the **Model a Slack block** template, with `gh issue create -R elastic/isomer --label enhancement --title "feat(sdk): model the Slack carousel block"` and a body that follows the template: the block's Slack reference page, the fields the pack emits, the limits Slack documents for it, and the primitive that needs it.
4. Put the issue's reference in a comment beside the pack's interface for the block, as in the example above, so whoever removes the wrapper can find it.

### Modeling a block in Isomer

1. Add the block's interface to `define/slack_blocks.ts` and to the `SlackBlock` union. The type list in `render/slack/unmodeled.ts` does not compile until the type is added there too.
2. Add a `SLACK_LIMITS` entry for each limit Slack documents, fit it in the envelope, and check it in `slackLimitProblems` (`render/slack/limit_problems.ts`). A block carrying a fallback then stands down past those limits with no further code.
3. If Slack rejects the block inside a `container` or past a count per message, add its rule to `render/slack/fallback.ts`, with the stand-in for a block that carries no fallback.
4. Export the new types from the `./slack` barrels, and say in the release notes that packs wrapping the type can drop the wrapper. `SlackBlock` grows in minor releases, so a consumer's exhaustive `switch` over it needs a `default`.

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
- Each `markdown` segment is a document of its own. A link or image reference whose definition is in another segment resolves to that definition, the first definition of the label winning as it did in the source, and like every authored reference prints inline. Footnote definitions stay where they were written, so a footnote cited from another segment prints as its label.
- Names match case-insensitively and whole, and the element carries the name as listed. Attribute names are lower-cased, the first of a repeated name wins, a bare attribute is `''`, and values are as written: entities are not decoded, and an unquoted value keeps a trailing `/` (`path=/api/>` is `/api/`), as in HTML. A quoted value stays on one line and holds no backtick, so a code span opened before the tag still closes where CommonMark closes it.
- Whitespace-only `markdown` segments are dropped. With no tag in the source, the result is one segment built by `md.authored` from the source as written. The private-use characters U+E000 and U+E001 are reserved for the placeholders: in the source, literal or as a character reference, they become U+FFFD.
- Past the parse budget (measured on the source as written, tags included), at the parser's recursion limit, or with blocks nested more than 64 levels deep, the source is cut at each tag and every piece degrades to inert text, as `md.authored` degrades; with no parse to say otherwise, a tag inside code is cut there too.

`md.authored(segment.source)` rebuilds a parsed segment's `content`, so a host whose composition nodes hold strings can store `source` instead.

## Next

[Dispatch](dispatch.md) · [Frame](frame.md)
