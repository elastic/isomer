/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS, type SlackBlock } from './blocks';
import { escapeMrkdwn } from './format';
import { dataTableAsTable } from './rich_text';
import { isUnmodeledSlackBlock } from './unmodeled';

const FALLBACK = Symbol.for('elastic.isomer.slack_block_fallback');

interface Carried {
  fallback: readonly SlackBlock[];
  placement?: SlackBlockPlacement;
}

/** Where Slack accepts blocks of one type, beyond their fields' limits. */
interface SlackBlockRule<TBlock> {
  /** Slack rejects it inside a `container`. */
  topLevelOnly?: true;
  /** Slack rejects a message with more. */
  perMessage?: number;
  /** What stands in for a block that carries no fallback. */
  standIn?: (block: TBlock) => SlackBlock[];
}

/** Where Slack accepts a block Isomer has no rule for, as a pack states it through {@link slackWithFallback}. */
export type SlackBlockPlacement = Pick<
  SlackBlockRule<never>,
  'topLevelOnly' | 'perMessage'
>;

const carried = (block: SlackBlock): Carried | undefined =>
  (block as { [FALLBACK]?: Carried })[FALLBACK];

/**
 * `block` carrying the blocks that stand in for it wherever Slack would reject it: inside a `container` when its type is top-level only, past its type's count per message, or past a limit fitting cannot meet. For a block from `unmodeledSlackBlock`, `placement` states those rules until Isomer has its own for the type, which then wins; a block that already carries a placement keeps it. Both are under a symbol key, so they never reach the JSON sent to Slack.
 */
export const slackWithFallback = <TBlock extends { readonly type: string }>(
  block: TBlock,
  fallback: readonly SlackBlock[],
  placement?: SlackBlockPlacement
): TBlock => {
  const kept = placement ?? carried(block as unknown as SlackBlock)?.placement;
  return {
    ...block,
    [FALLBACK]: {
      fallback,
      ...(kept && { placement: kept }),
    } satisfies Carried,
  };
};

/** The fallback {@link slackWithFallback} attached to `block`, if any. */
export const slackFallbackOf = (
  block: SlackBlock
): readonly SlackBlock[] | undefined => carried(block)?.fallback;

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

/** Where Slack accepts `block`: Isomer's rule for its type, or else the placement it carries. */
export const slackPlacementOf = (
  block: SlackBlock
): SlackBlockPlacement | undefined =>
  slackBlockRule(block.type) ?? carried(block)?.placement;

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

/** `blocks` with every top-level block past its type's `perMessage` replaced by its stand-in, through `fit`. A block with no stand-in counts but passes through. */
export const capBlocksPerMessage = (
  blocks: readonly SlackBlock[],
  fit: (block: SlackBlock) => SlackBlock[]
): SlackBlock[] => {
  const counts = new Map<string, number>();
  return blocks.flatMap((block) => {
    const max = slackPlacementOf(block)?.perMessage;
    if (max === undefined) {
      return [block];
    }
    const count = (counts.get(block.type) ?? 0) + 1;
    counts.set(block.type, count);
    const standIn = count > max ? slackStandInFor(block) : undefined;
    return standIn ? standIn.flatMap(fit) : [block];
  });
};
