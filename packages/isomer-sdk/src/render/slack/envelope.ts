/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '../../composition/composition';
import type { PrimitiveNode } from '../../define/primitive_module';
import type { MarkdownEnvelopeDispatcher } from '../markdown/envelope';
import { renderTextEnvelope } from '../text/envelope';

import {
  createSlackAssetCollector,
  type SlackAssetCollector,
  type SlackAssetRequest,
} from './assets';
import { enforceBlockBudget } from './block_budget';
import {
  SLACK_LIMITS,
  type SlackBlock,
  type SlackContainerChildBlock,
  type SlackHeaderBlock,
} from './blocks';
import { containerWithChildren, isContainer } from './container';
import { contextBlock } from './context_block';
import {
  isSlackNativeOnly,
  perMessageCap,
  slackFallbackOf,
  type SlackNodeOptions,
  slackNodeOptions,
  slackStandInFor,
  withoutSlackFallbacks,
} from './fallback';
import { fitBlock } from './fit_blocks';
import { tableLimits } from './fit_tables';
import {
  assertSlackBaseUrl,
  clampMrkdwn,
  escapeMrkdwn,
  formatHeaderText,
} from './format';
import { stableSlackBlocks } from './layout';
import {
  isLayout,
  mapLayoutItems,
  nestedBlocks,
  withNestedBlocks,
} from './layout_shape';
import { splitBlockCounts } from './split_block_counts';
import { isUnmodeledSlackBlock } from './unmodeled';

/**
 * Adds Block Kit to {@link MarkdownEnvelopeDispatcher}.
 *
 * `renderSlack` may return no blocks, in which case the node contributes
 * nothing — the envelope spreads what it is given and does not degrade. That is
 * the dispatcher's job: it renders the node's markdown instead. The markdown
 * renderer is what that fallback reads, so it stays required even for a pack
 * with full Slack coverage.
 */
export interface SlackEnvelopeDispatcher<
  TNode extends PrimitiveNode,
> extends MarkdownEnvelopeDispatcher<TNode> {
  /** `collector` is absent unless the caller opted into asset collection, so a renderer must still degrade an image it cannot upload. */
  renderSlack(
    node: TNode,
    collector?: SlackAssetCollector,
    options?: SlackNodeOptions
  ): readonly SlackBlock[];
}

/** Options for {@link renderSlackEnvelope}. */
export interface SlackEnvelopeOptions extends SlackNodeOptions {
  /** Renders the composition's title and subtitle, in the blocks and the fallback `text`. Defaults to `true`. Pass `false` when the host already shows the title, or the body opens with its own. */
  heading?: boolean;
  /** Fallback `text` summary shown in notifications and previews, as `mrkdwn`; defaults to the text render, escaped. */
  text?: string;
  /** Whether to collect image upload requests alongside the blocks. */
  collectAssets?: boolean;
  /**
   * Whether to keep a block that carries a fallback from `slackWithFallback`, such as a native chart. Defaults to `true`. Pass `false` to replace every such block, at any depth, with its fallback before fitting, so the payload holds no block a host's Slack might refuse. A result's `withoutNativeBlocks` already holds that payload when it differs. With `collectAssets`, `assets` then lists the uploads a picture fallback needs.
   */
  nativeBlocks?: boolean;
}

/** What {@link renderSlackEnvelope} returns: one `chat.postMessage` payload. */
export interface SlackEnvelopeResult {
  /** Fallback text for the message. */
  text: string;
  /** Block Kit blocks, fitted to Slack's limits. */
  blocks: SlackBlock[];
  /** Images referenced by `blocks` that the host must upload first. */
  assets: SlackAssetRequest[];
  /** Present when `nativeBlocks: false` posts other blocks, as when a posted block carries a fallback, such as a native chart: the `blocks` and `assets` it renders, to post with the same `text` when Slack refuses this message. */
  withoutNativeBlocks?: Pick<SlackEnvelopeResult, 'blocks' | 'assets'>;
}

/**
 * The composition as a `chat.postMessage` payload: notification `text`, blocks,
 * and the images the host must upload first.
 *
 * Degradation for a node with no `slack` renderer is the dispatcher's, which
 * has to own it to reach a child nested inside a container. The result is
 * fitted to Slack's limits — text is clamped, blocks past a count limit and
 * `rich_text` elements past a section's limit split, tables past a table limit
 * or the message's cell budget become rich text, a `data_table` past it its
 * fallback, and blocks past the message's limit are dropped — so the output is
 * always postable, except for a block from
 * `unmodeledSlackBlock` or of a type Isomer does not model, which passes
 * through unfitted. `assets` stays empty unless `collectAssets` is set.
 */
export const renderSlackEnvelope = <TNode extends PrimitiveNode>(
  composition: Composition<TNode>,
  dispatcher: SlackEnvelopeDispatcher<TNode>,
  options: SlackEnvelopeOptions = {}
): SlackEnvelopeResult => {
  const head: SlackBlock[] = [];
  // Without a collector, no node becomes a picture, so default output is safe
  // for callers that cannot upload files.
  const collector = options.collectAssets
    ? createSlackAssetCollector()
    : undefined;

  const { heading = true, baseUrl, nativeBlocks = true } = options;
  assertSlackBaseUrl(baseUrl);
  if (heading && composition.title) {
    head.push(headerBlock(composition.title, 1));
  }
  if (heading && composition.subtitle) {
    head.push(contextBlock([escapeMrkdwn(composition.subtitle)]));
  }
  const nodeOptions = slackNodeOptions(options);
  const body = composition.body.flatMap((node) =>
    dispatcher.renderSlack(node, collector, nodeOptions)
  );

  const fit = (rendered: readonly SlackBlock[]): SlackBlock[] => {
    // In document order, each block is counted toward its type's cap and then
    // held to the table limits; a stand-in for a `data_table` past the cell
    // budget is fitted and placed the same way, where the `data_table` was.
    const perMessage = perMessageCap(fitBlock);
    // A layout's items, and a container's layouts, count toward the caps too.
    const cap = (block: SlackBlock): SlackBlock[] =>
      isLayout(block)
        ? mapLayoutItems(block, cap)
        : isContainer(block)
          ? // Refitted, so a native block a listed layout leaves in it stands down fitted.
            fitBlock({
              ...block,
              child_blocks: block.child_blocks.flatMap(
                cap
              ) as SlackContainerChildBlock[],
            })
          : perMessage(block);
    const place = (block: SlackBlock): SlackBlock[] =>
      cap(block).flatMap(fitTables);
    const fitTables = tableLimits((block) => fitBlock(block).flatMap(place));
    const tabled = [...head, ...rendered.flatMap(fitBlock)].flatMap(place);
    // Slack's `fallback` holds stable blocks, fitted, and its tables spend the
    // message's cell budget after every posted table.
    const withFallbackField = (block: SlackBlock): SlackBlock => {
      const nested = withNestedBlocks(
        block,
        nestedBlocks(block).map(withFallbackField)
      );
      return isLayout(nested)
        ? {
            ...nested,
            fallback: (slackStandInFor(nested) ?? [])
              .flatMap(stableSlackBlocks)
              .flatMap(fitBlock)
              .flatMap(fitTables)
              .flatMap(splitBlockCounts)
              .flatMap(stableSlackBlocks),
          }
        : nested;
    };
    return enforceBlockBudget(
      tabled.flatMap(splitBlockCounts).map(withFallbackField)
    );
  };
  const payload = (
    fitted: readonly SlackBlock[]
  ): Pick<SlackEnvelopeResult, 'blocks' | 'assets'> => {
    // Only ask the host to upload assets whose placeholder block survived the
    // budget; blocks elided by `enforceBlockBudget` are never posted, so
    // uploading their files would be wasted (and orphaned) work.
    const keptRefs = collectSlackFileRefs(fitted);
    return {
      blocks: fitted.map(withoutSlackFallbacks),
      assets: collector
        ? collector.requests.filter((request) => keptRefs.has(request.ref))
        : [],
    };
  };

  const fallen = () => payload(fit(body.flatMap(swapInFallbacks)));
  const posted = nativeBlocks ? payload(fit(body)) : fallen();
  const withoutNativeBlocks =
    nativeBlocks && body.some(holdsFallback) ? fallen() : undefined;
  return {
    text: clampMrkdwn(
      options.text ??
        escapeMrkdwn(renderTextEnvelope(composition, dispatcher, { heading })),
      SLACK_LIMITS.fallbackTextChars
    ),
    ...posted,
    ...(withoutNativeBlocks &&
      !postsSameBlocks(posted.blocks, withoutNativeBlocks.blocks) && {
        withoutNativeBlocks,
      }),
  };
};

// Compares the JSON Slack receives; `assets` follow from its file refs.
const postsSameBlocks = (
  blocks: readonly SlackBlock[],
  others: readonly SlackBlock[]
): boolean => JSON.stringify(blocks) === JSON.stringify(others);

const collectSlackFileRefs = (
  blocks: readonly SlackBlock[]
): ReadonlySet<string> => {
  const refs = new Set<string>();
  const visit = (block: SlackBlock): void => {
    if (block.type === 'image' && block.slack_file?.ref !== undefined) {
      refs.add(block.slack_file.ref);
    }
    // A wrapped container's children are posted too, as is a layout's
    // `fallback`, which a client that cannot draw it shows.
    nestedBlocks(block).forEach(visit);
    if (block.type === 'layout') {
      (block.fallback ?? []).forEach(visit);
    }
  };
  blocks.forEach(visit);
  return refs;
};

const holdsFallback = (block: SlackBlock): boolean =>
  slackFallbackOf(block) !== undefined ||
  isSlackNativeOnly(block) ||
  nestedBlocks(block).some(holdsFallback);

/** `block` with itself, or any block it holds, replaced by the fallback it carries, so no block that carries one is left. */
const swapInFallbacks = (block: SlackBlock): SlackBlock[] => {
  if (isSlackNativeOnly(block)) {
    return [];
  }
  const fallback = slackFallbackOf(block);
  if (fallback) {
    return fallback.flatMap(swapInFallbacks);
  }
  if (isLayout(block)) {
    // A layout is not a native block: its items swap theirs in.
    return mapLayoutItems(block, swapInFallbacks);
  }
  if (block.type !== 'container') {
    return [block];
  }
  const child_blocks = (block.child_blocks ?? []).flatMap(swapInFallbacks);
  // A container from `unmodeledSlackBlock` skips fitting, so it keeps its
  // shape and mark, with only its children's fallbacks swapped in.
  return isUnmodeledSlackBlock(block)
    ? [{ ...block, child_blocks: child_blocks as SlackContainerChildBlock[] }]
    : containerWithChildren(block, child_blocks);
};

const headerBlock = (
  title: string,
  level?: SlackHeaderBlock['level']
): SlackHeaderBlock => ({
  type: 'header',
  text: { type: 'plain_text', text: formatHeaderText(title), emoji: true },
  ...(level !== undefined ? { level } : {}),
});
