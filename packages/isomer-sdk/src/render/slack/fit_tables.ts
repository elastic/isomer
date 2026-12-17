/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackDataTableBlock,
  type SlackTableBlock,
} from './blocks';
import { containerWithChildren, isContainer } from './container';
import { slackStandInFor } from './fallback';
import { isLayout, mapLayoutItems } from './layout_shape';
import {
  degradeTable,
  fillEmptyCells,
  fitsTableShape,
  tableCharCount,
} from './rich_text';
import { isUnmodeledSlackBlock } from './unmodeled';

// Slack counts table cell characters across the whole message, not per block,
// so a composition whose tables individually fit can still be rejected. In
// document order, a table is kept if its shape fits and its cells fit what the
// kept ones left. Slack does not say whether `table` and `data_table` share a
// budget, so both spend one: a `table` within `tableCellCharsPerMessage`, a
// `data_table` within `dataTableCellCharsPerMessage`. A `data_table` past it
// gives way to its stand-in, each block through `placeStandIn`, which fits it
// here in turn. The result fits one block, counting across every call.
export const tableLimits = (
  placeStandIn: (block: SlackBlock) => SlackBlock[]
): ((block: SlackBlock) => SlackBlock[]) => {
  let spent = 0;
  const keep = (
    block: SlackTableBlock | SlackDataTableBlock,
    budget: number
  ): boolean => {
    const cost = tableCharCount(block);
    if (spent + cost > budget) {
      return false;
    }
    spent += cost;
    return true;
  };
  const fit = (block: SlackBlock): SlackBlock[] => {
    if (isContainer(block)) {
      return containerWithChildren(block, block.child_blocks.flatMap(fit));
    }
    if (isLayout(block)) {
      return mapLayoutItems(block, fit);
    }
    if (isUnmodeledSlackBlock(block)) {
      return [block];
    }
    if (block.type === 'data_table') {
      return keep(block, SLACK_LIMITS.dataTableCellCharsPerMessage)
        ? [block]
        : (slackStandInFor(block) ?? []).flatMap(placeStandIn);
    }
    if (block.type !== 'table') {
      return [block];
    }
    const filled = fillEmptyCells(block);
    return fitsTableShape(filled) &&
      keep(filled, SLACK_LIMITS.tableCellCharsPerMessage)
      ? [filled]
      : degradeTable(block);
  };
  return fit;
};
