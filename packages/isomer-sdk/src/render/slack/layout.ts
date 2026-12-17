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
  type SlackHeaderLevel,
  type SlackLayoutBlock,
  type SlackLayoutChildBlock,
  type SlackLayoutFallbackBlock,
  type SlackLayoutItem,
} from './blocks';
import {
  isContainer,
  nestsLayoutOrContainer,
  slackContainer,
  unwrapContainer,
} from './container';
import {
  isSlackNativeOnly,
  slackFallbackOf,
  slackStandInFor,
  slackWithFallback,
} from './fallback';
import { formatHeaderText } from './format';
import {
  isLayout,
  layoutItemBlocks,
  listedLayout,
  nestedBlocks,
} from './layout_shape';
import { isUnmodeledSlackBlock } from './unmodeled';

// Slack keeps these from sharing a layout row with one another.
const WIDE_TYPES: ReadonlySet<string> = new Set([
  'carousel',
  'data_table',
  'data_visualization',
]);

/** Whether Slack keeps `block` from sharing a layout row with another such block. */
export const isWideSlackBlock = (block: SlackBlock): boolean =>
  WIDE_TYPES.has(block.type);

const WIDTH_WEIGHT = { narrow: 1, standard: 2, wide: 3 } as const;

/** An item's share of its row, as Slack weighs its `width`. */
export const layoutItemWeight = ({ width }: SlackLayoutItem): number =>
  WIDTH_WEIGHT[width ?? 'standard'] ?? WIDTH_WEIGHT.standard;

/** Whether a `data_visualization` among `items` has more than half their weight, as Slack requires; `true` when none is there. */
export const chartHasRoom = (items: readonly SlackLayoutItem[]): boolean => {
  const total = items.reduce((sum, item) => sum + layoutItemWeight(item), 0);
  return items.every(
    (item) =>
      item.block?.type !== 'data_visualization' ||
      2 * layoutItemWeight(item) > total
  );
};

const isChart = ({ block }: SlackLayoutItem): boolean =>
  block.type === 'data_visualization';

// A chart takes `wide`, and its neighbours `narrow` if it still needs the room.
const withChartRoom = (items: SlackLayoutItem[]): SlackLayoutItem[] => {
  if (chartHasRoom(items)) {
    return items;
  }
  const widened = items.map((item): SlackLayoutItem =>
    isChart(item) ? { ...item, width: 'wide' } : item
  );
  return chartHasRoom(widened)
    ? widened
    : widened.map((item) =>
        isChart(item) ? item : { ...item, width: 'narrow' }
      );
};

// Starts a row before an item past `layoutRowItems`, or a wide block where the
// row already holds one.
const splitRow = (items: readonly SlackLayoutItem[]): SlackLayoutItem[][] =>
  items.reduce<SlackLayoutItem[][]>((rows, item) => {
    const row = rows.at(-1);
    const full =
      !row ||
      row.length >= SLACK_LIMITS.layoutRowItems ||
      (isWideSlackBlock(item.block) &&
        row.some(({ block }) => isWideSlackBlock(block)));
    if (full) {
      rows.push([item]);
    } else {
      row.push(item);
    }
    return rows;
  }, []);

/**
 * `layout` with its rows fitted to Slack's rules, as one layout per
 * `layoutRows` rows: a row past `layoutRowItems`, or holding a second
 * `carousel`, `data_table` or `data_visualization`, continues in the next row,
 * and a chart short of more than half its row is made `wide`, and its
 * neighbours `narrow` if it is still short. Only the first layout keeps the
 * `block_id` and shows the label; where the layout carries its own fallback,
 * the rest carry an empty one, so the fallback is shown once. A layout with no
 * items is listed.
 */
export const shapeLayout = (layout: SlackLayoutBlock): SlackBlock[] => {
  const rows = (layout.rows ?? [])
    .flatMap((row) => splitRow(row?.items ?? []))
    .map((items) => ({ items: withChartRoom(items) }));
  if (rows.length === 0) {
    return listedLayout(layout);
  }
  const ownFallback = slackFallbackOf(layout);
  const pieces = Array.from(
    { length: Math.ceil(rows.length / SLACK_LIMITS.layoutRows) },
    (_, index) =>
      rows.slice(
        index * SLACK_LIMITS.layoutRows,
        (index + 1) * SLACK_LIMITS.layoutRows
      )
  );
  return pieces.map((pieceRows, index): SlackLayoutBlock => {
    if (index === 0) {
      return { ...layout, rows: pieceRows };
    }
    const {
      block_id: _blockId,
      is_label_visible: _visible,
      fallback,
      ...rest
    } = layout;
    const piece: SlackLayoutBlock = {
      ...rest,
      rows: pieceRows,
      ...(fallback !== undefined && { fallback: [] }),
    };
    return ownFallback ? slackWithFallback(piece, []) : piece;
  });
};

const STABLE_TYPES: ReadonlySet<string> = new Set([
  'context',
  'divider',
  'header',
  'image',
  'rich_text',
  'section',
  'table',
  'video',
]);

/** Whether Slack accepts `block` in a layout's `fallback`. */
export const isStableSlackBlock = (block: SlackBlock): boolean =>
  !isUnmodeledSlackBlock(block) && STABLE_TYPES.has(block?.type);

/**
 * `block` as the stable blocks Slack accepts in a layout's `fallback`: a
 * container as its title and children, a block that carries a fallback, or
 * has a stand-in, as that, and anything else, such as `actions`, a block from
 * `unmodeledSlackBlock` or one marked native-only, as nothing.
 */
export const stableSlackBlocks = (
  block: SlackBlock
): SlackLayoutFallbackBlock[] => {
  if (isUnmodeledSlackBlock(block) || isSlackNativeOnly(block)) {
    return [];
  }
  if (STABLE_TYPES.has(block.type)) {
    return [block as SlackLayoutFallbackBlock];
  }
  if (isContainer(block)) {
    return unwrapContainer(block).flatMap(stableSlackBlocks);
  }
  return (slackStandInFor(block) ?? []).flatMap(stableSlackBlocks);
};

// An unvalidated payload's item may have no block, which the checker reports.
const nestedWeight = (block: SlackBlock | undefined): number =>
  !block
    ? 0
    : isLayout(block)
      ? slackBlockWeight(block)
      : 1 +
        nestedBlocks(block).reduce(
          (sum, child) => sum + nestedWeight(child),
          0
        );

/**
 * What `block` counts toward `blocksPerMessage`: one, plus, for a `layout`,
 * every block nested in it and each block of its `fallback`, and, for a
 * `container`, what each layout among its children counts. Slack counts a
 * layout's nested blocks; whether it counts the `fallback` it does not say, so
 * it counts here too.
 */
export const slackBlockWeight = (block: SlackBlock): number => {
  if (isUnmodeledSlackBlock(block)) {
    return 1;
  }
  if (isLayout(block)) {
    return (
      1 +
      layoutItemBlocks(block).reduce(
        (sum, child) => sum + nestedWeight(child),
        0
      ) +
      (block.fallback?.length ?? 0)
    );
  }
  return (
    1 +
    (block.type === 'container' ? (block.child_blocks ?? []) : []).reduce(
      (sum, child) => sum + (isLayout(child) ? slackBlockWeight(child) : 0),
      0
    )
  );
};

/** One cell of a {@link slackLayout} row: the blocks one node rendered to, under an optional title. */
export interface SlackLayoutCell {
  /** Typically from `scope.renderSlack`. */
  blocks: readonly SlackBlock[];
  /** Titles the `container` that holds the blocks. */
  title?: string;
  /** The cell's share of its row; a chart's own row sets its own. */
  width?: SlackLayoutItem['width'];
}

/** Options for {@link slackLayout}: the layout's optional fields, and the level of the `header` a cell's title falls back to. */
export type SlackLayoutOptions = Partial<
  Pick<SlackLayoutBlock, 'block_id' | 'is_label_visible' | 'grid_lines'>
> & { fallbackLevel?: SlackHeaderLevel };

const header = (title: string, level?: SlackHeaderLevel): SlackHeaderBlock => ({
  type: 'header',
  text: { type: 'plain_text', text: formatHeaderText(title), emoji: true },
  ...(level === undefined ? {} : { level }),
});

const wideTitle = (block: SlackBlock): string | undefined =>
  block.type === 'data_visualization'
    ? block.title
    : block.type === 'data_table'
      ? block.caption
      : undefined;

// A block Slack takes as one item: no layout, and no container or layout two
// levels down.
const asItemBlock = (
  block: SlackBlock | undefined
): SlackLayoutChildBlock | undefined =>
  block && !isLayout(block) && !nestsLayoutOrContainer(block)
    ? block
    : undefined;

// `blocks` as one item: the one block, a header for a title alone, or a
// container under the title.
const oneItem = (
  title: string | undefined,
  blocks: readonly SlackBlock[],
  level: SlackHeaderLevel | undefined
): SlackLayoutChildBlock | undefined => {
  if (!title) {
    return blocks.length === 1 ? asItemBlock(blocks[0]) : undefined;
  }
  if (blocks.length === 0) {
    return header(title, level);
  }
  const [container, ...more] = slackContainer(
    title,
    blocks,
    level === undefined ? {} : { fallbackLevel: level }
  );
  return more.length === 0 && container && isContainer(container)
    ? asItemBlock(container)
    : undefined;
};

// A cell as layout rows, `undefined` when it cannot be: one item in a shared
// row, or a row of its own holding its wide block, made `wide`, beside its
// other blocks as one item.
const cellRows = (
  { blocks, title, width }: SlackLayoutCell,
  level: SlackHeaderLevel | undefined
): SlackLayoutItem[][] | undefined => {
  const wide = blocks.filter(isWideSlackBlock);
  if (wide.length === 0) {
    if (!title && blocks.length === 0) {
      return [];
    }
    const block = oneItem(title, blocks, level);
    return block && [[{ block, ...(width && { width }) }]];
  }
  const [chart] = wide;
  if (wide.length > 1 || !asItemBlock(chart)) {
    return undefined;
  }
  const others = blocks.filter((block) => block !== chart);
  const sideTitle =
    others.length === 0 && title === wideTitle(chart!) ? undefined : title;
  const side =
    !sideTitle && others.length === 0
      ? undefined
      : oneItem(sideTitle, others, level);
  if (!side && (sideTitle || others.length > 0)) {
    return undefined;
  }
  return [
    [
      ...(side ? [{ block: side }] : []),
      { block: chart as SlackLayoutChildBlock, width: 'wide' as const },
    ],
  ];
};

const listedCell = (
  { blocks, title }: SlackLayoutCell,
  level: SlackHeaderLevel | undefined
): SlackBlock[] => [...(title ? [header(title, level)] : []), ...blocks];

/**
 * Rows of cells side by side as Block Kit `layout` blocks, from the blocks
 * each cell's node rendered to, typically through `scope.renderSlack`.
 *
 * A cell becomes one item: its one block, or a `container` under its title
 * holding its blocks, or its title alone as a `header`. A cell holding a
 * `data_visualization` or `data_table`, which Slack rejects in a container,
 * takes a row of its own: its other blocks as one item beside that block, made
 * `wide`, or the block alone where the cell's title is the block's own. A row
 * holding a cell that cannot become items, such as one with several blocks
 * and no title, is listed in reading order between layouts instead, each
 * cell's title a `header` at `fallbackLevel`. Every layout is fitted as the
 * envelope fits it, so only the first keeps `block_id` and shows the label.
 */
export const slackLayout = (
  label: string,
  rows: readonly (readonly SlackLayoutCell[])[],
  {
    fallbackLevel,
    block_id,
    is_label_visible,
    ...fields
  }: SlackLayoutOptions = {}
): SlackBlock[] => {
  const out: SlackBlock[] = [];
  let pending: SlackLayoutItem[][] = [];
  const flush = () => {
    if (pending.length > 0) {
      const first = !out.some(isLayout);
      out.push(
        ...shapeLayout({
          type: 'layout',
          label,
          rows: pending.map((items) => ({ items })),
          ...fields,
          ...(first && block_id !== undefined && { block_id }),
          ...(first && is_label_visible !== undefined && { is_label_visible }),
        })
      );
    }
    pending = [];
  };
  for (const row of rows) {
    const placed = row.map((cell) => cellRows(cell, fallbackLevel));
    if (placed.some((cellRowsOf) => cellRowsOf === undefined)) {
      flush();
      out.push(...row.flatMap((cell) => listedCell(cell, fallbackLevel)));
      continue;
    }
    let shared: SlackLayoutItem[] = [];
    for (const cellRowsOf of placed as SlackLayoutItem[][][]) {
      if (cellRowsOf.length === 0) {
        continue;
      }
      const [only, ...more] = cellRowsOf;
      if (
        only &&
        more.length === 0 &&
        !only.some(({ block }) => isWideSlackBlock(block))
      ) {
        shared.push(...only);
      } else {
        if (shared.length > 0) {
          pending.push(shared);
        }
        shared = [];
        pending.push(...cellRowsOf);
      }
    }
    if (shared.length > 0) {
      pending.push(shared);
    }
  }
  flush();
  return out;
};
