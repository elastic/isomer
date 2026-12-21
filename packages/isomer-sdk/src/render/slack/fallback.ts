/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SurfaceMap } from '../../define/primitive_module';

import { SLACK_LIMITS, type SlackBlock } from './blocks';
import { escapeMrkdwn, hasText, type SlackLinkOptions } from './format';
import { listedLayout, nestedBlocks, withNestedBlocks } from './layout_shape';
import { dataTableAsTable } from './rich_text';
import { isUnmodeledSlackBlock } from './unmodeled';

const FALLBACK = Symbol.for('elastic.isomer.slack_block_fallback');
const NATIVE_ONLY = Symbol.for('elastic.isomer.slack_block_native_only');

/**
 * What stands in for a native block where Slack refuses it. `table`, the default, is the fallback its renderer attached, such as a chart's table, or its picture with `collectAssets`. `summary` is nothing, so the node's other blocks, such as a chart's sentences, are left. `none` is nothing either, and with `nativeBlocks: false` the node's other blocks go too.
 */
export type SlackNativeFallback = NonNullable<
  SurfaceMap['slack']['env']['nativeFallback']
>;

/** Where a node's Slack blocks link to, and what stands in for its native blocks. */
export interface SlackNodeOptions extends SlackLinkOptions {
  /** Defaults to `'table'`. */
  nativeFallback?: SlackNativeFallback;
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

/** `block`, and every block it holds, a layout's `fallback` included, without the fallback {@link slackWithFallback} attached; `block` itself when none does. */
export const withoutSlackFallbacks = <TBlock extends SlackBlock>(
  block: TBlock
): TBlock => {
  const {
    [FALLBACK]: fallback,
    [NATIVE_ONLY]: nativeOnly,
    ...rest
  } = block as TBlock & {
    [FALLBACK]?: readonly SlackBlock[];
    [NATIVE_ONLY]?: true;
  };
  const nested = nestedBlocks(block);
  const children = nested.map(withoutSlackFallbacks);
  const field = block.type === 'layout' ? block.fallback : undefined;
  const fieldBlocks = field?.map(withoutSlackFallbacks);
  const unchanged =
    children.every((child, index) => child === nested[index]) &&
    (fieldBlocks ?? []).every((entry, index) => entry === field?.[index]);
  if (!fallback && !nativeOnly && unchanged) {
    return block;
  }
  const stripped = withNestedBlocks(rest as unknown as TBlock, children);
  return fieldBlocks ? { ...stripped, fallback: fieldBlocks } : stripped;
};

/** `options`' own {@link SlackNodeOptions}, leaving out those unset. */
export const slackNodeOptions = ({
  baseUrl,
  nativeFallback,
}: SlackNodeOptions): SlackNodeOptions => ({
  ...(baseUrl === undefined ? {} : { baseUrl }),
  ...(nativeFallback === undefined ? {} : { nativeFallback }),
});

// One shared array, so a container that applies the policy again to its children's blocks finds them already applied.
const NO_FALLBACK: readonly SlackBlock[] = Object.freeze([]);

/** Whether {@link withNativeFallback} marked `block` to go wherever the native blocks fall back wholesale, as with `nativeBlocks: false`. */
export const isSlackNativeOnly = (block: SlackBlock): boolean =>
  (block as { [NATIVE_ONLY]?: true })[NATIVE_ONLY] === true;

const holdsUnappliedFallback = (block: SlackBlock): boolean => {
  const fallback = slackFallbackOf(block);
  return (
    (fallback !== undefined && fallback !== NO_FALLBACK) ||
    nestedBlocks(block).some(holdsUnappliedFallback)
  );
};

const withNoFallbacks = <TBlock extends SlackBlock>(block: TBlock): TBlock => {
  const fallback = slackFallbackOf(block);
  if (fallback !== undefined && fallback !== NO_FALLBACK) {
    return slackWithFallback(block, NO_FALLBACK);
  }
  return holdsUnappliedFallback(block)
    ? withNestedBlocks(block, nestedBlocks(block).map(withNoFallbacks))
    : block;
};

/** `block`, and every block it holds, marked as {@link isSlackNativeOnly}; children too, so the mark survives a parent unwrapping or listing it. */
export const asNativeOnly = <TBlock extends SlackBlock>(
  block: TBlock
): TBlock =>
  withNestedBlocks(
    { ...block, [NATIVE_ONLY]: true },
    nestedBlocks(block).map(asNativeOnly)
  );

/** One node's `blocks` with the fallbacks `kind` asks for, inside containers too; `blocks` itself for `'table'`, or when no block holds a fallback it has not already applied to. */
export const withNativeFallback = (
  blocks: readonly SlackBlock[],
  kind: SlackNativeFallback = 'table'
): readonly SlackBlock[] =>
  kind === 'table' || !blocks.some(holdsUnappliedFallback)
    ? blocks
    : blocks.map((block) =>
        kind === 'none'
          ? asNativeOnly(withNoFallbacks(block))
          : withNoFallbacks(block)
      );

const SLACK_BLOCK_RULES: {
  readonly [K in SlackBlock['type']]?: SlackBlockRule<
    Extract<SlackBlock, { type: K }>
  >;
} = {
  data_table: {
    topLevelOnly: true,
    standIn: (block) => [dataTableAsTable(block)],
  },
  layout: {
    standIn: (block) =>
      block.fallback ? [...block.fallback] : listedLayout(block),
  },
  data_visualization: {
    topLevelOnly: true,
    perMessage: SLACK_LIMITS.dataVisualizationsPerMessage,
    standIn: ({ title }) =>
      hasText(title)
        ? [
            {
              type: 'section',
              text: { type: 'mrkdwn', text: escapeMrkdwn(title) },
            },
          ]
        : [],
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

/** `block`'s stand-in when its type is top-level only, which Slack rejects inside a container. */
export const topLevelOnlyStandIn = (
  block: SlackBlock
): SlackBlock[] | undefined =>
  slackBlockRule(block.type)?.topLevelOnly ? slackStandInFor(block) : undefined;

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
