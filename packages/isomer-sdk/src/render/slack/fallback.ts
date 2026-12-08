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
import { escapeMrkdwn } from './format';
import { dataTableAsTable } from './rich_text';
import { isUnmodeledSlackBlock } from './unmodeled';

const FALLBACK = Symbol.for('elastic.isomer.slack_block_fallback');

/** Where Slack accepts blocks of one type, beyond their fields' limits. */
interface SlackBlockRule<TBlock> {
  /** Slack rejects it inside a `container`. */
  topLevelOnly?: true;
  /** Slack rejects a message with more. */
  perMessage?: number;
  /** What stands in for a block that carries no fallback. */
  standIn?: (block: TBlock) => SlackBlock[];
}

/**
 * `block` carrying the blocks that stand in for it wherever Slack would reject it: inside a `container` when its type is top-level only, past its type's count per message, past a limit fitting cannot meet, or everywhere when the host renders with `nativeBlocks: false`. Isomer's rule for the block's type decides where it is accepted; a type with no rule is accepted anywhere. The fallback is held under a `Symbol.for` key, so it never reaches the JSON sent to Slack, and `renderSlackEnvelope` drops it from the blocks it returns.
 */
export const slackWithFallback = <TBlock extends { readonly type: string }>(
  block: TBlock,
  fallback: readonly SlackBlock[]
): TBlock => ({ ...block, [FALLBACK]: fallback });

/** The fallback {@link slackWithFallback} attached to `block`, if any. */
export const slackFallbackOf = (
  block: SlackBlock
): readonly SlackBlock[] | undefined =>
  (block as { [FALLBACK]?: readonly SlackBlock[] })[FALLBACK];

/** `block`, and every block it holds, without the fallback {@link slackWithFallback} attached; `block` itself when none does. */
export const withoutSlackFallbacks = <TBlock extends SlackBlock>(
  block: TBlock
): TBlock => {
  const { [FALLBACK]: fallback, ...rest } = block as TBlock & {
    [FALLBACK]?: readonly SlackBlock[];
  };
  const { child_blocks } = rest as {
    child_blocks?: SlackContainerChildBlock[];
  };
  const children =
    block.type === 'container' ? child_blocks?.map(withoutSlackFallbacks) : [];
  const unchanged = (children ?? []).every(
    (child, index) => child === child_blocks?.[index]
  );
  if (!fallback && unchanged) {
    return block;
  }
  return (unchanged ? rest : { ...rest, child_blocks: children }) as TBlock;
};

const SLACK_BLOCK_RULES: {
  readonly [K in SlackBlock['type']]?: SlackBlockRule<
    Extract<SlackBlock, { type: K }>
  >;
} = {
  data_table: {
    topLevelOnly: true,
    standIn: (block) => [dataTableAsTable(block)],
  },
  data_visualization: {
    topLevelOnly: true,
    perMessage: SLACK_LIMITS.dataVisualizationsPerMessage,
    standIn: ({ title }) => [
      { type: 'section', text: { type: 'mrkdwn', text: escapeMrkdwn(title) } },
    ],
  },
};

/** Isomer's rule for blocks of `type`. */
export const slackBlockRule = (
  type: string
): SlackBlockRule<SlackBlock> | undefined =>
  (SLACK_BLOCK_RULES as Record<string, SlackBlockRule<SlackBlock>>)[type];

/** The blocks that stand in for `block`: its fallback, else its modeled type's stand-in; `undefined` when it has neither. */
export const slackStandInFor = (
  block: SlackBlock
): SlackBlock[] | undefined => {
  const fallback = slackFallbackOf(block);
  if (fallback) {
    return [...fallback];
  }
  return isUnmodeledSlackBlock(block)
    ? undefined
    : slackBlockRule(block.type)?.standIn?.(block);
};

/** A top-level block, or its stand-in through `fit` and capped in turn once its type is past its `perMessage`, counting across every call. A block with no stand-in counts but passes through. */
export const perMessageCap = (
  fit: (block: SlackBlock) => SlackBlock[]
): ((block: SlackBlock) => SlackBlock[]) => {
  const counts = new Map<string, number>();
  // A stand-in is counted too, since it can hold a block of a capped type.
  const cap = (block: SlackBlock): SlackBlock[] => {
    const max = slackBlockRule(block.type)?.perMessage;
    if (max === undefined) {
      return [block];
    }
    const count = (counts.get(block.type) ?? 0) + 1;
    counts.set(block.type, count);
    const standIn = count > max ? slackStandInFor(block) : undefined;
    return standIn ? standIn.flatMap(fit).flatMap(cap) : [block];
  };
  return cap;
};

/** `blocks` with every top-level block past its type's `perMessage` replaced by its stand-in, through `fit`, and the stand-in capped in turn. A block with no stand-in counts but passes through. */
export const capBlocksPerMessage = (
  blocks: readonly SlackBlock[],
  fit: (block: SlackBlock) => SlackBlock[]
): SlackBlock[] => blocks.flatMap(perMessageCap(fit));
