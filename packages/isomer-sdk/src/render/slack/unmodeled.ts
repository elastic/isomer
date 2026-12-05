/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackBlock, SlackLayoutChildBlock } from './blocks';

const UNMODELED = Symbol.for('elastic.isomer.slack_unmodeled_block');

const MODELED_BLOCK_TYPES: Readonly<Record<SlackBlock['type'], true>> = {
  actions: true,
  container: true,
  context: true,
  data_table: true,
  data_visualization: true,
  divider: true,
  header: true,
  image: true,
  layout: true,
  rich_text: true,
  section: true,
  table: true,
  video: true,
};

/** Whether Isomer models Block Kit blocks of `type`, so a renderer returns them as a {@link SlackBlock} without {@link unmodeledSlackBlock}. */
export const isModeledSlackBlockType = (
  type: string
): type is SlackBlock['type'] =>
  Object.prototype.hasOwnProperty.call(MODELED_BLOCK_TYPES, type);

type UnmodeledBlock = Exclude<SlackLayoutChildBlock, { type: 'container' }>;

interface UnmodeledSlackBlock {
  /** @deprecated Isomer models this block type: return it without `unmodeledSlackBlock`, so the envelope fits it. */
  <const TBlock extends { readonly type: SlackBlock['type'] }>(
    block: TBlock
  ): UnmodeledBlock;
  <const TBlock extends { readonly type: string }>(
    block: TBlock
  ): UnmodeledBlock;
}

/**
 * A Block Kit block Isomer does not model yet, typed so a `slack` renderer can return it, or put it in a container's `child_blocks` or a layout's items.
 *
 * The envelope passes it through unfitted, so Slack rejects the whole message if it breaks a limit, or if Slack does not accept it inside a container. In a layout, a row holding a type Slack refuses there is unwrapped. A literal `type` Isomer models is deprecated: return that block unwrapped. Pass the block's interface as `TBlock` to check its fields.
 */
export const unmodeledSlackBlock: UnmodeledSlackBlock = (block: {
  readonly type: string;
}) => ({ ...block, [UNMODELED]: true }) as unknown as UnmodeledBlock;

/** Whether `block` came from {@link unmodeledSlackBlock}. The mark is a symbol key, so it never reaches the JSON sent to Slack. */
export const isUnmodeledSlackBlock = (block: unknown): boolean =>
  typeof block === 'object' &&
  block !== null &&
  (block as { [UNMODELED]?: unknown })[UNMODELED] === true;
