# Slack

`renderSlackEnvelope` turns a composition into one postable Block Kit payload: this page covers how it fits blocks to Slack's limits, the builders for sections and layouts, checking a payload, and blocks Isomer does not model yet.

## How Slack output is fitted

`renderSlackEnvelope` always returns a postable payload, fitting the rendered blocks to Slack's limits (`SLACK_LIMITS`) in a fixed order:

1. **Block fitting.** Every block a renderer returns is fitted on its own:
   - An image whose `image_url` is past `imageUrlChars` leaves its alt text: an `image` block becomes a `context` block holding it, a context image element a `mrkdwn` element, and a section's image accessory is dropped, its alt text following in a `context` block.
   - Each Slack-limited text is cut to its `SLACK_LIMITS` entry, keeping the leading text, cut at a grapheme boundary, and ending in `…`: header, section text and fields, context elements, image and video titles, video description and `author_name`, image alt text, button text, select placeholders, and option and option-group labels. A `mrkdwn` text is never cut inside a `<…>` link or mention or an entity; formatting marks are left as they fall, and Slack prints an unclosed one as written. An option's `value` is cut to `optionValueChars`, a button's to `buttonValueChars`, and an `action_id` to `actionIdChars`, with no `…`, since a host reads them back; a button's or overflow option's `url` past `urlChars` is dropped rather than cut.
   - A `data_visualization` block's `title` is cut to `dataVisualizationTitleChars` and its axis labels to `dataVisualizationAxisLabelChars`. Its other labels are matched across the chart, so none is cut: a chart past any other `dataVisualization*` limit, or breaking a rule Slack states for the block, is replaced by its fallback ([Blocks with a fallback](#blocks-with-a-fallback)).
   - A `data_table` block's empty `raw_text` cells, which Slack rejects, show `—`. One that still breaks a rule Slack states for the block, such as rows of different lengths or a `rich_text` header cell, is replaced by its fallback.
   - A menu keeps its first `optionsPerSelect` options, `optionsPerChoice` for radio buttons and checkboxes, or `optionsPerOverflow` for an overflow menu; a grouped select keeps its first `optionGroupsPerSelect` groups and the first `optionsPerSelect` options of each. An initial option becomes the emitted option of its (cut) value, or is dropped when none is emitted, as `initial_options` is when none remain.
   - In a `rich_text` block, a section, quote, or preformatted element past `sectionTextChars` splits into adjacent elements of its type with nothing added between them, so its text is kept whole. A link or tag within that length stays whole; anything longer splits at grapheme boundaries (a grapheme past the length at code points) into inlines of its own type and style, so a long link becomes adjacent links to the same URL whose labels, or the URL where it has none, run on, and a long tag adjacent tags of its color. A list is left as is, and table cell text is not clamped.
2. **Table limits.** Slack counts table cell characters across the whole message, not per block, so tables that individually fit can still push the message over.
   - In document order, a table is kept if it has between one and `tableRows` rows, each with between one and `tableColumns` cells, and its cells fit what the tables kept before it left of `tableCellCharsPerMessage`. In a kept table, a `raw_text` cell with empty text, which Slack rejects, shows `—`, counted toward the budget.
   - A `data_table` is kept if its cells fit what is left of `dataTableCellCharsPerMessage`. Slack does not say whether the two blocks share a budget, so every kept table and `data_table` spends one, and a `data_table` past it gives way to its fallback ([Blocks with a fallback](#blocks-with-a-fallback)), which is fitted as in step 1, counted toward its types' counts per message where the `data_table` was in document order, and then held to these table limits. The envelope never turns a `table` into a `data_table`: a renderer chooses one.
   - Any other table is replaced by one `rich_text` block, and no cell is clamped. Each row prints its columns, to the wider of the header and the row, as `heading: cell`, the heading bold with its own styles, and a blank section parts the rows.
   - A cell keeps its inlines, styles, sections, lists, quotes, and preformatted blocks as separate elements, and a list keeps its items as the cell gave them; a blank heading leaves its cell alone, a heading that is not one section prints its blocks, bold, above the cell. An empty row, or an empty element in a cell, prints nothing. A section ends its line before the next one unless its rendered text already ends in a line terminator, and long elements split as in step 1.
   - A table whose rows past the header have no cells prints its headings, and one with nothing to print, such as a table with no rows, is dropped.
3. **Count limits.** The envelope arranges nothing: the blocks stay in the order and shape the renderers returned, with no divider, spacer, or merged section added. Then a `context` block past `contextElements`, an `actions` block past `buttonsPerActions`, and a section past `fieldsPerSection` fields split into consecutive blocks of the same type, with nothing between them; only the first keeps the `block_id`, and a section's text and accessory stay on it.
4. **Block budget.** If the blocks still count past `blocksPerMessage`, layouts are listed in reading order, from the last back, until they fit ([Side by side on Slack](#side-by-side-on-slack)); past it still, the remainder is truncated and replaced with a trailing context block noting how many were elided.

`assets` lists only the uploads for blocks that survive step 4.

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

`slackLimitProblems({ text, blocks })` lists where a payload breaks `SLACK_LIMITS`, one message per problem naming the block path, and is empty when Slack would accept it. For a `data_table` it reports Slack's rules too: a caption, 2 to `dataTableRows` rows of one length, no `rich_text` header cell, a finite `raw_number`, a whole-number `page_size` from 1 to `dataTablePageSize`, a `row_header_column_index` within the row, cells past `dataTableCellCharsPerMessage` across the message's `data_table` blocks, and one inside a container. For a `layout` it reports 1 to `layoutRows` rows of 1 to `layoutRowItems` items, an item with no block or holding a layout, more than one `carousel`, `data_table` or `data_visualization` in a row, a `data_visualization` with half its row's weight or less, a container and layout nested three levels deep, a `fallback` block Slack does not accept there, and counts the message's blocks as step 4 does. It also reports a `header` text or `container` title that is empty or only whitespace, and a block wrapped in `unmodeledSlackBlock` whose type Isomer models. It cannot check a block of a type Isomer does not model; `unmodeledSlackBlockTypes(blocks)` names those types, a container's children included. The SDK's envelope tests hold every payload they render to it, and `isomer-studio check` runs it on each example's Slack output.

`slackBlockKitBuilderUrl(blocks)` returns a link that opens the blocks as a message in Slack's Block Kit Builder. The blocks travel in the URL's fragment, so they never reach a server, but the link holds the whole message, so a host logs it only outside production. Studio's Slack source view links to it.

## When a container needs a Slack renderer

A container with no `slack` renderer and no `hasOwnContent` renders its children one by one in `children()` order when `collectAssets` is on and a picture visible on Slack and snapshot sits below it. The picture reaches the upload path, and the other children render as they would on their own, respecting Slack visibility. Without `collectAssets`, the container renders as its whole Markdown instead, so its Slack output depends on that option. Rendering children separately can use a block per child or more, reaching Slack's 50-block message cap sooner.

A container that adds text of its own, such as a title or label, must declare `hasOwnContent` or that text is left out when its children render separately. A container with `hasOwnContent` true keeps its whole Markdown instead, and needs a `slack` renderer for its pictures to be collected. A container that wraps its children in a list, table, or quote also needs a `slack` renderer to preserve that formatting when pictures are collected. The renderer recurses through `scope.renderSlack` and passes the collector on:

```ts
slack: ({ items }, { collector, scope }) =>
  items.flatMap((item) => scope.renderSlack(item, collector)),
```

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

A container may recurse through `scope.renderOn('slack', child, { collector })` instead and gets the same blocks, a child with no `slack` renderer degraded through its Markdown and a picture type swapped for its picture, with `undefined` where `scope.renderSlack` returns `[]` ([Slack in dispatch](dispatch.md#slack-three-behaviours-the-other-surfaces-do-not-have)).

The options are the container's own optional fields, `subtitle`, `icon`, `width`, `is_collapsible`, `default_collapsed`, `has_header_divider`, and `block_id`, plus `fallbackLevel`. The title is collapsed to one line and cut to `containerTitleChars`; a title that is empty or only whitespace builds no container, and the blocks are returned as they are. When the body renders to no blocks, or to more than `containerChildBlocks`, the section falls back to a `header` at `fallbackLevel` followed by the blocks. A container among the children, such as a nested section's, is unwrapped into this one, since Slack does not accept a container inside another.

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

A cell becomes one item: its one block, a `container` under its title holding its blocks, or its title alone as a `header`. A title that is only whitespace counts as none. Its `width`, `narrow`, `standard` or `wide`, weighs its share of the row 1, 2 or 3. A cell holding a `data_visualization` or `data_table`, which a container cannot hold, takes a row of its own, its other blocks as one item beside that block, made `wide`; where its title is the block's own title or caption and it holds nothing else, the block is the item alone. A row holding a cell that cannot become items, such as one with several blocks and no title, or two charts, is listed in reading order between layouts instead, each cell's title a `header` at `fallbackLevel`. The options are the layout's `block_id`, `is_label_visible` and `grid_lines`, plus `fallbackLevel`. The label is what Slack shows above the layout only with `is_label_visible`, and is cut to `layoutLabelChars`.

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

## Next

[Frame](frame.md) for the `snapshot` walk · [Rendering](rendering.md) for the other envelopes
