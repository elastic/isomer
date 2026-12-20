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
  let weight = total(blocks);
  if (weight <= SLACK_LIMITS.blocksPerMessage) {
    return blocks;
  }
  // Walked from the end: `pending` is still to visit, `done` (reversed) holds no layout.
  const pending = [...blocks];
  const done: SlackBlock[] = [];
  while (weight > SLACK_LIMITS.blocksPerMessage && pending.length > 0) {
    const block = pending.pop()!;
    if (holdsLayout(block)) {
      const listed = listLayouts(block);
      weight += total(listed) - slackBlockWeight(block);
      listed.forEach((entry) => pending.push(entry));
    } else {
      done.push(block);
    }
  }
  const fitted = [...pending, ...done.reverse()];
  return weight > SLACK_LIMITS.blocksPerMessage
    ? truncateWithNotice(fitted)
    : fitted;
};
