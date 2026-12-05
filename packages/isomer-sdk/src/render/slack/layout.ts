/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackHeaderBlock,
  type SlackLayoutBlock,
  type SlackLayoutChildBlock,
  type SlackLayoutItem,
  type SlackLayoutRow,
} from './blocks';
import { slackContainer } from './container';
import { formatHeaderText } from './format';
import { isUnmodeledSlackBlock } from './unmodeled';

/** Block types Slack accepts as a layout item, unmodeled ones included. */
const LAYOUT_CHILD_TYPES: ReadonlySet<string> = new Set([
  'actions',
  'alert',
  'card',
  'carousel',
  'container',
  'context',
  'data_table',
  'data_visualization',
  'divider',
  'file',
  'header',
  'image',
  'input',
  'rich_text',
  'section',
  'table',
  'video',
]);

/** Whether Slack accepts a block of `type` as a layout item. */
export const isLayoutChildType = (type: string): boolean =>
  LAYOUT_CHILD_TYPES.has(type);

const DATA_TABLE_ROW_CLASHES: ReadonlySet<string> = new Set([
  'carousel',
  'data_visualization',
]);

/** Whether Slack rejects a layout row of blocks of `types`: a `data_table` beside a `carousel` or `data_visualization`. */
export const isClashingLayoutRow = (types: readonly string[]): boolean =>
  types.includes('data_table') &&
  types.some((type) => DATA_TABLE_ROW_CLASHES.has(type));

const isLayoutChild = (block: SlackBlock): block is SlackLayoutChildBlock =>
  isLayoutChildType(block.type);

/** A layout Isomer fits, as opposed to one passed through `unmodeledSlackBlock`. */
export const isLayout = (block: SlackBlock): block is SlackLayoutBlock =>
  block.type === 'layout' && !isUnmodeledSlackBlock(block);

const list = <T>(value: readonly T[] | undefined): readonly T[] => value ?? [];

/** The blocks a container or layout holds, in reading order. */
export const childBlocksOf = (block: SlackBlock): readonly SlackBlock[] => {
  switch (block.type) {
    case 'container':
      return list(block.child_blocks);
    case 'layout':
      return list(block.rows).flatMap(({ items }) =>
        list(items).map(({ block: child }) => child)
      );
    default:
      return [];
  }
};

const nestedCount = (block: SlackBlock): number =>
  childBlocksOf(block).reduce((total, child) => total + nestedCount(child), 1);

/** What `block` counts toward `blocksPerMessage`: a layout counts every block nested in it, wherever it sits. */
export const slackBlockWeight = (block: SlackBlock): number =>
  block.type === 'layout'
    ? nestedCount(block)
    : childBlocksOf(block).reduce(
        (total, child) =>
          child.type === 'layout' ? total + nestedCount(child) : total,
        1
      );

const labelHeader = (label: string): SlackHeaderBlock => ({
  type: 'header',
  text: { type: 'plain_text', text: formatHeaderText(label), emoji: true },
});

/** A layout as the blocks it holds in reading order, led by its label as a `header` when the label is visible. */
export const unwrapLayout = ({
  label,
  is_label_visible,
  rows,
}: SlackLayoutBlock): SlackBlock[] => [
  ...(is_label_visible ? [labelHeader(label)] : []),
  ...list(rows).flatMap(({ items }) => list(items).map(({ block }) => block)),
];

type PlacedItem = Omit<SlackLayoutItem, 'block'> & {
  readonly blocks: readonly SlackBlock[];
};

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  );

// Undefined unless every item placed as one block Slack accepts in a layout, in a row it accepts.
const itemsOf = (row: readonly PlacedItem[]): SlackLayoutItem[] | undefined => {
  const items: SlackLayoutItem[] = [];
  for (const { blocks, ...item } of row) {
    const [block] = blocks;
    if (blocks.length !== 1 || !block || !isLayoutChild(block)) {
      return undefined;
    }
    items.push({ ...item, block });
  }
  return isClashingLayoutRow(items.map(({ block: { type } }) => type))
    ? undefined
    : items;
};

/**
 * `layout` holding `rows`, split into rows of at most `layoutRowItems` and layouts of at most `layoutRows`.
 * A row with an item that is not one block Slack accepts in a layout is unwrapped in place into its blocks.
 * Only the first layout keeps `block_id`; a visible label that no layout leads with becomes a `header`.
 */
const assembleLayout = (
  layout: SlackLayoutBlock,
  rows: readonly (readonly PlacedItem[])[]
): SlackBlock[] => {
  const { block_id, is_label_visible, ...rest } = layout;
  const placed = rows
    .flatMap((row) => chunks(row, SLACK_LIMITS.layoutRowItems))
    .map((row) => ({ row, items: itemsOf(row) }));
  const labelLeads = Boolean(is_label_visible) && !placed[0]?.items;
  const out: SlackBlock[] = labelLeads ? [labelHeader(layout.label)] : [];
  let first = true;
  let run: SlackLayoutRow[] = [];
  const flush = () => {
    for (const chunk of chunks(run, SLACK_LIMITS.layoutRows)) {
      out.push(
        first && !labelLeads
          ? { ...layout, rows: chunk }
          : {
              ...rest,
              ...(first && block_id !== undefined && { block_id }),
              rows: chunk,
            }
      );
      first = false;
    }
    run = [];
  };
  for (const { row, items } of placed) {
    if (items) {
      run.push({ items });
    } else {
      flush();
      out.push(...row.flatMap(({ blocks }) => blocks));
    }
  }
  flush();
  return out;
};

/** {@link assembleLayout} over `layout`'s own rows, each item's block replaced by what `fit` returns. */
export const layoutWithRows = (
  layout: SlackLayoutBlock,
  fit: (block: SlackBlock) => SlackBlock[]
): SlackBlock[] =>
  assembleLayout(
    layout,
    list(layout.rows).map(({ items }) =>
      list(items).map(({ block, ...item }) => ({ ...item, blocks: fit(block) }))
    )
  );

/** One item of a {@link slackLayout} row. */
export interface SlackLayoutCell extends Omit<SlackLayoutItem, 'block'> {
  /** Titles a `container` holding `blocks`, so several blocks share one item. */
  title?: string;
  blocks: readonly SlackBlock[];
}

/** Options for {@link slackLayout}: the layout's optional fields. */
export type SlackLayoutOptions = Partial<
  Pick<SlackLayoutBlock, 'block_id' | 'is_label_visible' | 'grid_lines'>
>;

/**
 * Cells side by side as Block Kit `layout` blocks, from rows of cells whose blocks typically come from `scope.renderSlack`.
 *
 * A titled cell is a `container` built by `slackContainer`. A row with a cell that is not one block Slack accepts in a layout, such as an untitled cell of several blocks, is unwrapped in place into its blocks.
 */
export const slackLayout = (
  label: string,
  rows: readonly (readonly SlackLayoutCell[])[],
  options: SlackLayoutOptions = {}
): SlackBlock[] =>
  assembleLayout(
    { type: 'layout', label, ...options, rows: [] },
    rows.map((cells) =>
      cells.map(({ title, blocks, ...item }) => ({
        ...item,
        blocks: title === undefined ? blocks : slackContainer(title, blocks),
      }))
    )
  );
