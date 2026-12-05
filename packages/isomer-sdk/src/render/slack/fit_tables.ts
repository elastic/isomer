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
import { isLayout, layoutWithRows } from './layout';
import {
  dataTableAsTable,
  degradeTable,
  fillEmptyCells,
  fitsDataTableShape,
  fitsTableShape,
  tableAsDataTable,
  tableCharCount,
} from './rich_text';
import { isUnmodeledSlackBlock } from './unmodeled';

// Slack counts table cell characters across the whole message, not per block,
// so a composition whose tables individually fit can still be rejected. In
// document order, a table is kept if its shape fits and its cells fit what the
// kept ones left. Slack does not say whether `table` and `data_table` share a
// budget, so both spend one: a `table` within `tableCellCharsPerMessage`, a
// `data_table` within `dataTableCellCharsPerMessage`.
export const enforceTableLimits = (
  blocks: readonly SlackBlock[],
  dataTables = false
): SlackBlock[] => {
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
  const keepData = (block: SlackDataTableBlock): boolean =>
    fitsDataTableShape(block) &&
    keep(block, SLACK_LIMITS.dataTableCellCharsPerMessage);
  const fitTable = (
    block: SlackTableBlock,
    topLevel: boolean
  ): SlackBlock[] => {
    const filled = fillEmptyCells(block);
    if (
      fitsTableShape(filled) &&
      keep(filled, SLACK_LIMITS.tableCellCharsPerMessage)
    ) {
      return [filled];
    }
    const data = tableAsDataTable(filled);
    return dataTables && topLevel && keepData(data)
      ? [data]
      : degradeTable(block);
  };
  const fit = (block: SlackBlock, topLevel: boolean): SlackBlock[] => {
    if (isContainer(block)) {
      return containerWithChildren(
        block,
        block.child_blocks.flatMap((child) => fit(child, false))
      );
    }
    if (isLayout(block)) {
      return layoutWithRows(block, (child) => fit(child, false));
    }
    if (isUnmodeledSlackBlock(block)) {
      return [block];
    }
    if (block.type === 'data_table') {
      const filled = fillEmptyCells(block);
      return dataTables && topLevel && keepData(filled)
        ? [filled]
        : fitTable(dataTableAsTable(block), topLevel);
    }
    return block.type === 'table' ? fitTable(block, topLevel) : [block];
  };
  return blocks.flatMap((block) => fit(block, true));
};
