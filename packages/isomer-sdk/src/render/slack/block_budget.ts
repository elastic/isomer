/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackContainerChildBlock,
} from './blocks';
import { isContainer } from './container';
import { contextBlock } from './context_block';
import { fitBlock } from './fit_blocks';
import { italic } from './format';
import { slackBlockWeight } from './layout';
import { isLayout, listedLayout } from './layout_shape';

const total = (blocks: readonly SlackBlock[]): number =>
  blocks.reduce((sum, block) => sum + slackBlockWeight(block), 0);

const holdsLayout = (block: SlackBlock): boolean =>
  isLayout(block) || (isContainer(block) && block.child_blocks.some(isLayout));

// A layout listed in reading order weighs less than the layout: its nested
// blocks count once, and its `fallback` not at all. In a container, the
// container is refitted, so a native block it rejects stands down fitted.
const listLayouts = (block: SlackBlock): SlackBlock[] =>
  isLayout(block)
    ? listedLayout(block)
    : isContainer(block)
      ? fitBlock({
          ...block,
          child_blocks: block.child_blocks.flatMap((child) =>
            isLayout(child) ? listedLayout(child) : [child]
          ) as SlackContainerChildBlock[],
        })
      : [block];

const truncateWithNotice = (blocks: readonly SlackBlock[]): SlackBlock[] => {
  const kept: SlackBlock[] = [];
  let weight = 0;
  for (const block of blocks) {
    const next = slackBlockWeight(block);
    if (weight + next > SLACK_LIMITS.blocksPerMessage - 1) {
      break;
    }
    kept.push(block);
    weight += next;
  }
  const dropped = blocks.length - kept.length;
  kept.push(
    contextBlock([
      italic(`+${dropped} more blocks elided to fit Slack's limit.`),
    ])
  );
  return kept;
};

/** `blocks` within `blocksPerMessage`, by what each counts: past it, layouts are listed from the last back, then the rest is truncated with a notice. */
export const enforceBlockBudget = (blocks: SlackBlock[]): SlackBlock[] => {
  let fitted = blocks;
  while (total(fitted) > SLACK_LIMITS.blocksPerMessage) {
    const index = fitted.map(holdsLayout).lastIndexOf(true);
    if (index === -1) {
      return truncateWithNotice(fitted);
    }
    fitted = [
      ...fitted.slice(0, index),
      ...listLayouts(fitted[index]!),
      ...fitted.slice(index + 1),
    ];
  }
  return fitted;
};
