/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS, type SlackBlock } from './blocks';
import { containerWithChildren, isContainer } from './container';
import { contextBlock } from './context_block';
import { italic } from './format';
import { isLayout, slackBlockWeight, unwrapLayout } from './layout';
import { isSpacer } from './rhythm';

const MAX = SLACK_LIMITS.blocksPerMessage;

const weightOf = (blocks: readonly SlackBlock[]): number =>
  blocks.reduce((total, block) => total + slackBlockWeight(block), 0);

// Unwrapped, a layout's items count one each at the top level, and a
// container's children not at all.
const withoutLayouts = (block: SlackBlock): SlackBlock[] => {
  if (isLayout(block)) {
    return unwrapLayout(block);
  }
  return isContainer(block) && block.child_blocks.some(isLayout)
    ? containerWithChildren(
        block,
        block.child_blocks.flatMap((child) =>
          isLayout(child) ? unwrapLayout(child) : [child]
        )
      )
    : [block];
};

const truncateWithNotice = (blocks: SlackBlock[]): SlackBlock[] => {
  const kept: SlackBlock[] = [];
  let weight = 0;
  for (const block of blocks) {
    weight += slackBlockWeight(block);
    if (weight > MAX - 1) {
      break;
    }
    kept.push(block);
  }
  const dropped = blocks.length - kept.length;
  kept.push(
    contextBlock([
      italic(`+${dropped} more blocks elided to fit Slack's limit.`),
    ])
  );
  return kept;
};

export const enforceBlockBudget = (blocks: SlackBlock[]): SlackBlock[] => {
  let weight = weightOf(blocks);
  if (weight <= MAX) {
    return blocks;
  }
  const trimmed = [...blocks];
  for (let index = trimmed.length - 1; index >= 0 && weight > MAX; index -= 1) {
    if (isSpacer(trimmed[index]!)) {
      trimmed.splice(index, 1);
      weight -= 1;
    }
  }
  for (let index = trimmed.length - 1; index >= 0 && weight > MAX; index -= 1) {
    const block = trimmed[index]!;
    const unwrapped = withoutLayouts(block);
    const saved = slackBlockWeight(block) - weightOf(unwrapped);
    if (saved > 0) {
      trimmed.splice(index, 1, ...unwrapped);
      weight -= saved;
    }
  }
  return weight <= MAX ? trimmed : truncateWithNotice(trimmed);
};
