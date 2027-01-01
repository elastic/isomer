# Dispatch

The dispatcher is how a node reaches its renderer. It is built once from a flat list of definitions, keyed on `type` and nothing else, and every surface renders through it — which is what keeps one inventory behind all of them.

```ts
const dispatcher = createPrimitiveDispatcher<MyNode, MyPackTypes>(definitions, {
  label: 'isomer runtime',
  isSlackAssetType: (type) => pictureTypes.has(type),
});
```

Duplicate types throw at construction, with the label in front of the message so a composed runtime says which one. `surfaces` adds [registered surfaces](#registered-surfaces) beyond the built-in five.

## What it exposes

| Method                                            | Returns                                                                                      |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `renderOn(surface, node, extras)`                 | The surface's output, or `undefined` when the node is hidden or has no renderer              |
| `renderReact(node, context?)`                     | `ReactNode`                                                                                  |
| `renderSnapshot(node, context, theme, key)`       | `ReactNode` — the `react` renderer, gated on `snapshot` visibility and keyed                 |
| `renderText(node)`                                | `string` — empty when nothing rendered                                                       |
| `renderMarkdown(node, { baseUrl }?)`              | `string` — `md` content serialized; empty when nothing rendered                              |
| `renderMarkdownContent(node, { baseUrl }?)`       | `MarkdownContent` — the child's content, empty when it is hidden                             |
| `renderSlack(node, collector?, { baseUrl }?)`     | `readonly T['slackBlock'][]` — `SlackBlock` unless the pack binds it                         |
| `collectStyles(node, styles, context)`            | nothing; the collector is mutated                                                            |
| `estimateSnapshotHeight(node, { width, theme }?)` | `number` — `0` when hidden or unmeasured; `width` and `theme` reach `metrics.snapshotHeight` |
| `validate(node, path, errors)`                    | nothing; errors are appended                                                                 |
| `definitions`, `getDefinition(node)`              | the inventory, and one entry — `getDefinition` throws on an unknown type                     |

## What every render goes through

`renderOn` is the single path, and it applies three things in order before a renderer ever sees the node.

**Surface visibility.** A node may carry `surfaces: ['text', 'markdown']`, and anything outside that list returns `undefined` — deliberately absent, not empty. This is how an author hides a decorative node from text or a text-only note from an image.

**Renderer presence.** No renderer for this surface, `undefined` again. For `text` and `markdown` the wrappers coerce that to `''`; for `snapshot` the absence is what validation warns about.

**`sanitize`.** The definition's hook runs on the node, and may return `null` to drop it. Because it sits here rather than in each renderer, a renderer invoked with an unvalidated node still cannot emit an unsafe URL.

`renderSnapshot`'s `theme` reaches the renderer as `env.theme`: the frame's resolved palette for this render, supplied by `BoundFrame.resolveTheme`. `renderReact`/the `react` surface pass no theme — a bare React render has no `Frame` to resolve one from — so `env.theme` is `undefined` there; [Light and dark](rendering.md#light-and-dark) covers color the stylesheet does not reach. On `snapshot`, a container's `scope.renderReact(child, context)` preserves the frame palette and snapshot visibility through every descendant, even when the container passes a fresh context. The scope retains those values when passed to a deferred React component. `scope.renderOn` selects its surface and extras explicitly.

## RenderScope

Container primitives recurse — a `row` renders its children — but a pack cannot import another pack's renderers. Every renderer receives a render scope as `scope` on its env bag, erased to `PrimitiveNode` so a child owned by another pack still type-checks. A container renders its children with `scope.render`, which reads the same on every surface:

```ts
react: (node, { scope }) => node.items.map((item) => scope.render!(item)),
text: (node, { scope }) => node.items.map((item) => scope.render!(item)).join('\n'),
markdown: (node, { scope }) => node.items.map((item) => scope.render!(item)),
slack: (node, { scope }) => node.items.flatMap((item) => scope.render!(item)),
```

`scope.render(node, overrides?)` renders on the surface the scope was created for, with what the parent was given: `context` and `theme` on `react` and `snapshot`, `collector`, `baseUrl`, and `nativeFallback` on `slack`, `baseUrl` on `markdown`, and the extras of a [registered surface](#registered-surfaces). `overrides` replaces the values it names, as `scope.render!(child, { context: childContext })` does. It returns what the matching per-surface method returns: a `ReactNode`, a `string`, `MarkdownContent`, or `readonly SlackBlock[]` with the Markdown fallback and the picture swap. Its types follow the surface: `env.scope` is a `RenderScope<T, PrimitiveNode, S>`. The dispatcher supplies `render` to every renderer, but its type is optional so a dispatcher or a hand-written scope can still be passed to a renderer directly. The examples assert its presence with `!`; direct calls to a renderer that uses it must supply it. On a scope typed for any surface, `RenderScope<T>`, `render` returns `any`, so such a scope still fits where a surface's scope is expected; type its result where you use it.

The per-surface methods are the cross-surface tool, for a renderer that needs another surface's output, such as Slack alt text from `renderText`. They take what they forward by hand: `scope.renderReact(child, context)` and `scope.renderSlack(child, collector)` pass on only what they are given, so a child rendered through `scope.renderReact(child)` gets `{}`, losing `enhancements`, `anchors`, and `onEvent`, and one rendered through `scope.renderSlack(child)` loses the picture swap. `baseUrl`, `nativeFallback`, and the `snapshot` palette reach children through either.

`PrimitiveDispatcher` extends `RenderScope`, adding `renderSnapshot` and `renderSlack`'s `options`, and leaving out `render`, which needs the surface a render is on. The dispatcher's own methods (`renderText(node)`, `renderSlack(node, collector?)`, …) stay positional. On both the dispatcher and the scope, `renderReact`'s `context` is typed by `ReactContextArg`: it may be omitted only when `{}` is a complete context for the pack. A React container that defers children into a component passes that component `scope`, since React invokes it after the parent renderer has returned.

## Registered surfaces

A surface Isomer does not ship, such as a native UI toolkit, an email-safe HTML subset, or another chat platform, renders through the same `renderOn` as the built-in ones. Its `SurfaceDefinition` goes in the dispatcher's `surfaces` option, which is what a runtime does with every surface registered through [`createCoreIsomerRuntime({ surfaces })`](../runtime/surfaces.md#adding-a-surface):

```ts
const terminal: SurfaceDefinition<'terminal'> = {
  name: 'terminal',
  visibleAs: 'react',
  renderers: { table: renderTableForTerminal },
  fallback: (node, { scope }) => scope.renderText(node),
};

dispatcher.renderOn('terminal', node, { columns: 80 });
```

`renderOn(name, node, extras)` applies these rules, in this order, at the root and to every child a container renders through `scope.renderOn(name, …)`:

1. **Visibility.** The node's `surfaces` allowlist must name the surface, or its `visibleAs`. Without `visibleAs`, a node marked `surfaces: ['react', 'text']` is hidden from the new surface. With `visibleAs: 'react'`, a surface that draws interactive UI appears wherever `react` is listed, so a composition written before the surface existed loses no node on it.
2. **`sanitize`.** A `null` result renders nothing.
3. **A renderer.** The primitive's own `renderers[name]` comes first, then the surface's `renderers[type]`, then the primitive's `renderers[renderer]`, as `snapshot` reuses `react`.
4. **`fallback`.** It draws a node nothing else draws, with the same env. Without one, the node renders nothing.

Both places for a renderer are supported. A `renderers` table supplied with the surface keeps platform imports out of a pack's main entry, and one function can serve many types. A key no pack defines throws `UNKNOWN_PRIMITIVE_TYPE`. To put a renderer on the primitive itself, type it by augmenting `SurfaceExtensions`, which ships with the package that defines the surface:

```ts
declare module '@elastic/isomer-sdk' {
  interface SurfaceExtensions<T extends PackTypes> {
    terminal: {
      env: { scope: RenderScope<T, PrimitiveNode, 'terminal'>; columns: number };
      output: string;
    };
  }
}
```

Each key becomes an optional entry of every primitive's `Renderers`, and `scope.renderOn('terminal', …)` takes and returns that entry's types. Code that does not import the augmentation does not see the entry. A surface with no entry still renders: its env is an open bag, and its output is `unknown`.

Typing `scope` with the surface's name types `scope.render`, which renders on the registered surface with the render's extras, `overrides` aside. `scope.render` returns the surface's output as its renderer returned it, except inside a reused renderer, where it returns what the reused surface's method would, such as `''` for a hidden child under `renderer: 'text'`. Inside a reused renderer, `scope` keeps children on the registered surface: `scope.render`, its `renderOn` for the reused name, and the matching method (`renderReact`, `renderText`, `renderMarkdown` and `renderMarkdownContent`, or `renderSlack`), render on the registered surface instead. So `{ name, renderer: 'react', visibleAs: 'snapshot' }` draws what `snapshot` draws, and `{ name, renderer: 'slack', visibleAs: 'slack', fallback }` with a Markdown `fallback` draws what `renderSlack` draws without a collector. A test holds both equivalences.

A name must be a letter followed by letters, digits, `_`, or `-` (`SURFACE_NAME_PATTERN`), and not `native`, which a capability report uses for how a surface supports a primitive; otherwise construction throws `INVALID_SURFACE_NAME`. A built-in name, or one registered twice, throws `DUPLICATE_SURFACE`.

## Slack: three behaviours the other surfaces do not have

`renderSlack` is the only method with real branching, because Slack is the surface with both a fallback and an upload path.

**Picture swap.** When a collector is passed and the node's type was declared a picture by its pack, the dispatcher renders its _text_ as alt text, allocates a file reference, and builds an `image` block. That is how a chart arrives in Slack as a PNG rather than as a markdown approximation of one. The node's `slack` renderer, if it has one, runs first, and what it returns is the signal: when any block it returns carries a fallback from `slackWithFallback`, such as a native `data_visualization`, the dispatcher keeps its blocks and makes the picture the fallback of each block that carries one. When none does, as when the renderer cannot draw the node natively and returns its Markdown blocks, the picture is taken and the renderer's blocks are discarded. A renderer always returns blocks; there is no `null` to ask for the picture.

**Markdown fallback.** With no Slack renderer, the dispatcher converts the node's mandatory markdown to Block Kit. A missing renderer degrades; it does not disappear. An empty table cell in the fallback stays empty; [`renderSlackEnvelope`](slack.md#how-slack-output-is-fitted) shows `—` in it when it keeps the table.

**Relative links.** `renderSlack`'s `baseUrl` reaches the renderer as `env.baseUrl` and the markdown fallback as its base, and the `scope` a Slack renderer is handed carries it to every child it renders through `scope.renderSlack` or `scope.renderOn('slack', …)`, so a container forwards nothing. A leaf renderer that builds its own links passes it on: `link(href, label, baseUrl)` or `slackLinkUrl(href, baseUrl)`. [URL trust](url-trust.md#relative-links-on-slack) covers what resolves.

**Links on Markdown.** `renderMarkdown` and `renderMarkdownContent` take a `baseUrl` too, and it reaches the renderer as `env.baseUrl` and every child it renders through `scope.renderMarkdown`, `scope.renderMarkdownContent`, or `scope.renderOn('markdown', …)`. A Slack render carries its `baseUrl` to the Markdown it renders as well, its fallback included. Markdown keeps a relative href as written either way; the base is for a link a renderer builds itself, such as a route in the host's app that has no URL without one. A base that is not an absolute `http` or `https` URL throws `INVALID_BASE_URL`, as on Slack ([Bases for Markdown](url-trust.md#bases-for-markdown)).

**Native fallbacks.** `renderSlack`'s `nativeFallback` reaches the renderer as `env.nativeFallback` and every child through `scope`, as `baseUrl` does. The dispatcher applies it to what `renderSlack` returns for each node, after the picture swap: with `summary`, each block that carries a fallback falls back to nothing instead, and with `none`, so does every other block of the node. A renderer attaches its one fallback and need not read it ([Blocks with a fallback](slack.md#blocks-with-a-fallback)).

Content built with `md` is read from its tree by `markdownContentToSlackBlocks`: paragraphs, headings, lists, and code become `rich_text`, whose text is literal and whose bold, italic, strikethrough, and code are style flags, so nothing is escaped and nesting survives exactly; tables become `table` blocks with each row at the header's width, as React has them, a formatted cell as rich text and an empty plain cell, which Slack rejects, as `—` (through the envelope, only in a table it keeps, so one it prints as rich text leaves a blank heading blank), and a thematic break a `divider`. A hard break is a line break. Nothing is cut: a section, quote, or code block past `sectionTextChars` splits, and a table past `tableRows` or `tableColumns` prints as rich text, both as [the Slack envelope fits them](slack.md#how-slack-output-is-fitted). A list item and a table cell are not capped, and the message-wide `tableCellCharsPerMessage` budget is the envelope's, since it counts every table in the message. A quote is one level, nested quotes spread into it: its text is a `rich_text_quote`, and a list or code block it holds keeps a quote border. Inside a list item, a quote's blocks are the item's; a block a rich-text list item cannot hold, such as a table, follows the item on its own, and the list resumes after it. Links keep the URL policy, and an image becomes a link to its source. Slack cannot resolve a relative URL, so only an absolute `http`, `https`, or `mailto` URL links, or a relative link when a `baseUrl` is given (`markdownContentToSlackBlocks(content, { baseUrl })`); any other link prints its styled label, and an image with a relative source its alt text.

`md.authored` source is parsed where it sits, with the CommonMark and GFM parser that sanitizes it, and its tree is translated the same way. Escapes and character references resolve to the characters they stand for, a link or image reference to its first definition, a footnote prints its `[^label]`, and a task item leads with `☑` or `☐`. Raw HTML prints as text. Source past the parse budget `md.authored` applies prints as its literal paragraphs: Markdown output carries it as inert text, with its `[`, `]`, `\`, `` ` ``, `~`, and `<` escaped, but Slack prints the authored characters.

`renderMarkdownContent` from `./react` reads the same tree into React elements, so a pack's `react` renderer needs no Markdown parser of its own: paragraphs, headings, lists (with task boxes and an ordered list's `start`), quotes, code (`language-*` class), tables (with column alignment, and each row at the header's width: a short row gains empty cells and a long one loses those past it, though a table whose header width times its row count passes 16,384 cells keeps each short row's authored cells), thematic breaks, inline marks, links, images, and footnotes. The elements are unstyled. Links keep the URL policy as `md` applies it, checking each destination as parsed, without decoding it again, as React sets it literally: a blocked link keeps its label on `#`, and a blocked image prints its alt text. A reference link or image keeps its definition's title. A list is loose, with each item's paragraphs as `p`, when it or any item is spread, or an item holds two paragraphs; a loose task item's box leads its first `p`. Unlike Slack, a relative URL links. Footnotes follow GFM, unlike the Markdown and Slack surfaces, which print them as written: a reference is a superscript link numbered by first reference, and the definitions it cites follow the content in a `section.footnotes` list, each closing with a link back to every reference, while a definition nothing cites is left out. Each `md.authored` source is a document of its own, so a label cites the definition in its own source. Their ids come from React's `useId`, so they are unique within one React render; a host that puts separately rendered markup on one page gives each render its own `identifierPrefix`. A reference whose definition is not in the content prints as its `[^label]`.

The elements carry no class until a pack asks for one: `renderMarkdownContent(content, { className })` calls `className` with each element's `MarkdownContentElement` and puts the class it returns on that element, so a pack styles Markdown through its own handles rather than descendant selectors that also reach Markdown nested in other primitives. Each element is named by the Markdown node it renders: `paragraph`, `heading` (with `depth`), `blockquote`, `list` (with `ordered`, and `depth` counting enclosing lists from 1), `listItem`, `taskCheckbox` (with `checked`), `code` (the `pre`; its `code` keeps only `language-*`), `table`, `tableHead`, `tableBody`, `tableRow`, `tableCell` (with `header`), `thematicBreak`, `strong`, `emphasis`, `delete`, `inlineCode`, `link`, `image`, `footnoteReference` (the `sup` around a reference's link), `footnotes` (the `section` after the content, which keeps its `footnotes` class beside the one returned; its `ol` and `li` are a `list` and `listItem`s), and `footnoteBackReference`. An empty or missing class adds none, and without `className` the output is unchanged.

```ts
renderMarkdownContent(node.body, {
  className: (element) =>
    element.type === 'heading'
      ? `my-pack-h${element.depth}`
      : `my-pack-${element.type}`,
});
```

The collector is opt-in, so default output stays safe for a caller that cannot upload files. `slackBlock` and `slackCollector` default to `SlackBlock` and `SlackAssetCollector` in `DefaultPackTypes`, so a dispatcher built from any pack is already a `SlackEnvelopeDispatcher`; a pack narrows them only when it carries its own block extensions.

## Next

[Rendering](rendering.md) for the envelopes wrapped around these calls · [Primitives](primitives.md) for what the renderers are · [Frame](frame.md) for the `snapshot` walk
