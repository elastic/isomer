/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { enforceBlockBudget } from './block_budget';
import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackContainerBlock,
  type SlackContainerChildBlock,
  type SlackLayoutBlock,
  type SlackLayoutChildBlock,
  type SlackSectionBlock,
} from './blocks';
import { isContainer } from './container';
import { contextBlock } from './context_block';
import { fitBlock } from './fit_blocks';
import { italic } from './format';
import { slackBlockWeight } from './layout';
import { isLayout, listedLayout } from './layout_shape';
import { unmodeledSlackBlock } from './unmodeled';

const total = (blocks: readonly SlackBlock[]): number =>
  blocks.reduce((sum, block) => sum + slackBlockWeight(block), 0);

/** Reference: lists the last layout and recounts until the blocks fit. */
const reference = (blocks: SlackBlock[]): SlackBlock[] => {
  const holdsLayout = (block: SlackBlock) =>
    isLayout(block) ||
    (isContainer(block) && block.child_blocks.some(isLayout));
  const list = (block: SlackBlock): SlackBlock[] =>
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
  let fitted = blocks;
  while (total(fitted) > SLACK_LIMITS.blocksPerMessage) {
    const index = fitted.map(holdsLayout).lastIndexOf(true);
    if (index === -1) {
      const kept: SlackBlock[] = [];
      let weight = 0;
      for (const block of fitted) {
        const next = slackBlockWeight(block);
        if (weight + next > SLACK_LIMITS.blocksPerMessage - 1) {
          break;
        }
        kept.push(block);
        weight += next;
      }
      kept.push(
        contextBlock([
          italic(
            `+${fitted.length - kept.length} more blocks elided to fit Slack's limit.`
          ),
        ])
      );
      return kept;
    }
    fitted = [
      ...fitted.slice(0, index),
      ...list(fitted[index]!),
      ...fitted.slice(index + 1),
    ];
  }
  return fitted;
};

const section = (text: string) => ({
  type: 'section' as const,
  text: { type: 'mrkdwn' as const, text },
});

const layout = (
  items: SlackLayoutChildBlock[],
  fields: Partial<SlackLayoutBlock> = {}
): SlackLayoutBlock => ({
  type: 'layout',
  label: 'Board',
  rows: [{ items: items.map((block) => ({ block })) }],
  ...fields,
});

const container = (
  child_blocks: SlackContainerChildBlock[]
): SlackContainerBlock => ({
  type: 'container',
  title: { type: 'plain_text', text: 'Box' },
  child_blocks,
});

/** A deterministic mix of sections, unmodeled blocks, layouts and containers holding layouts. */
const blocksFor = (seed: number, count: number): SlackBlock[] => {
  let state = seed;
  const next = (bound: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state % bound;
  };
  // Unmodeled blocks are opaque; a `markdown` block fits both a layout and a container.
  const leaf = (i: number): SlackLayoutChildBlock & SlackContainerChildBlock =>
    next(5) === 0
      ? (unmodeledSlackBlock({ type: 'markdown' }) as SlackSectionBlock)
      : section(`s${seed}-${i}`);
  const board = (i: number): SlackLayoutBlock =>
    layout(
      Array.from({ length: 1 + next(3) }, (_, j) =>
        next(6) === 0 ? container([section(`c${i}-${j}`)]) : leaf(i * 10 + j)
      ),
      {
        is_label_visible: next(2) === 0,
        ...(next(3) === 0 && { fallback: [section(`f${i}`)] }),
      }
    );
  return Array.from({ length: count }, (_, i): SlackBlock => {
    switch (next(4)) {
      case 0:
        return board(i);
      case 1:
        return container([leaf(i), board(i)]);
      default:
        return leaf(i);
    }
  });
};

describe('enforceBlockBudget', () => {
  it('returns blocks within the budget as they are', () => {
    const blocks = [section('a'), layout([section('b')])];
    expect(enforceBlockBudget(blocks)).toBe(blocks);
  });

  it('matches listing the last layout and recounting, on varied blocks', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      for (const count of [5, 15, 20, 30, 45, 80]) {
        const blocks = blocksFor(seed, count);
        expect(enforceBlockBudget(blocks)).toEqual(reference(blocks));
      }
    }
  });

  it('lists a layout a listed layout holds', () => {
    const inner = container([section('i'), layout([section('deep')])]);
    const blocks: SlackBlock[] = [
      ...Array.from({ length: 48 }, (_, i) => section(`s${i}`)),
      layout([inner, section('x')]),
    ];
    const fitted = enforceBlockBudget(blocks);
    expect(fitted).toEqual(reference(blocks));
    expect(total(fitted)).toBeLessThanOrEqual(SLACK_LIMITS.blocksPerMessage);
  });

  it('lists thousands of layouts, then truncates what still exceeds', () => {
    const blocks = Array.from({ length: 4000 }, (_, i) =>
      layout([section(`a${i}`), section(`b${i}`)])
    );
    const fitted = enforceBlockBudget(blocks);
    expect(fitted).toHaveLength(SLACK_LIMITS.blocksPerMessage);
    expect(fitted.at(-1)).toEqual(
      contextBlock([italic("+7951 more blocks elided to fit Slack's limit.")])
    );
  });
});
