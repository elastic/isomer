/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SlackBlock,
  SlackContainerChildBlock,
  SlackLayoutBlock,
  SlackLayoutChildBlock,
  SlackLayoutRow,
} from './blocks';
import { bold } from './format';
import { isUnmodeledSlackBlock } from './unmodeled';

/** A layout Isomer fits, as opposed to one passed through `unmodeledSlackBlock`. */
export const isLayout = (block: SlackBlock): block is SlackLayoutBlock =>
  block.type === 'layout' && !isUnmodeledSlackBlock(block);

// The checker and the fallback marks read unvalidated payloads, so a layout may lack its rows or items.
const rowsOf = (layout: SlackLayoutBlock): readonly SlackLayoutRow[] =>
  (layout.rows ?? []).map((row) => ({ ...row, items: row?.items ?? [] }));

/** Every block `layout`'s items hold, in reading order. */
export const layoutItemBlocks = (layout: SlackLayoutBlock): SlackBlock[] =>
  rowsOf(layout).flatMap(({ items }) => items.map(({ block }) => block));

/** The blocks a `container` or `layout` holds directly, in reading order; none for any other block. */
export const nestedBlocks = (block: SlackBlock): readonly SlackBlock[] => {
  if (block.type === 'container') {
    return block.child_blocks ?? [];
  }
  return block.type === 'layout' ? layoutItemBlocks(block) : [];
};

/** `block` holding `blocks`, one for each of {@link nestedBlocks}, in its place; `block` itself when every one is unchanged. */
export const withNestedBlocks = <TBlock extends SlackBlock>(
  block: TBlock,
  blocks: readonly SlackBlock[]
): TBlock => {
  const current = nestedBlocks(block);
  if (current.every((entry, index) => entry === blocks[index])) {
    return block;
  }
  if (block.type === 'container') {
    return { ...block, child_blocks: blocks as SlackContainerChildBlock[] };
  }
  let next = 0;
  return {
    ...block,
    rows: rowsOf(block as SlackLayoutBlock).map((row) => ({
      ...row,
      items: row.items.map((item) => ({
        ...item,
        block: blocks[next++] as SlackLayoutChildBlock,
      })),
    })),
  };
};

/** `layout` as blocks in reading order: its label, when shown, as a bold section, then the blocks of each item, `items` in place of its own when given. */
export const listedLayout = (
  layout: SlackLayoutBlock,
  items: readonly (readonly SlackBlock[])[] = layoutItemBlocks(layout).map(
    (block) => [block]
  )
): SlackBlock[] => [
  ...(layout.is_label_visible && layout.label
    ? [
        {
          type: 'section' as const,
          text: { type: 'mrkdwn' as const, text: bold(layout.label) },
        },
      ]
    : []),
  ...items.flat(),
];

/** `layout` with each item's block through `fit`, or, where `fit` leaves an item with other than one block, listed as {@link listedLayout} lists it, with the fitted blocks. */
export const mapLayoutItems = (
  layout: SlackLayoutBlock,
  fit: (block: SlackBlock) => readonly SlackBlock[]
): SlackBlock[] => {
  const fitted = layoutItemBlocks(layout).map(fit);
  return fitted.every(({ length }) => length === 1)
    ? [
        withNestedBlocks(
          layout,
          fitted.map(([block]) => block!)
        ),
      ]
    : listedLayout(layout, fitted);
};
