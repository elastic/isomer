/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS, type SlackBlock } from './blocks';
import { containerWithChildren } from './container';
import { SLACK_FIELD_LIMITS } from './field_limits';
import { mapLayoutItems } from './layout_shape';
import { isUnmodeledSlackBlock } from './unmodeled';

const FIELDS_PER_SECTION =
  SLACK_LIMITS[SLACK_FIELD_LIMITS.section.counts.fields];

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  );

// Splits a block past a count limit into blocks of its type. Only the first
// keeps a `block_id`, which Slack requires to be unique.
export const splitBlockCounts = (block: SlackBlock): SlackBlock[] => {
  if (isUnmodeledSlackBlock(block)) {
    return [block];
  }
  switch (block.type) {
    case 'container':
      return containerWithChildren(
        block,
        block.child_blocks.flatMap(splitBlockCounts)
      );
    case 'layout':
      return mapLayoutItems(block, splitBlockCounts);
    case 'context':
      return chunks(
        block.elements,
        SLACK_LIMITS[SLACK_FIELD_LIMITS.context.counts.elements]
      ).map((elements, index) =>
        index === 0 ? { ...block, elements } : { type: 'context', elements }
      );
    case 'actions':
      return chunks(
        block.elements,
        SLACK_LIMITS[SLACK_FIELD_LIMITS.actions.counts.elements]
      ).map((elements, index) =>
        index === 0 ? { ...block, elements } : { type: 'actions', elements }
      );
    case 'section': {
      if (!block.fields || block.fields.length <= FIELDS_PER_SECTION) {
        return [block];
      }
      return chunks(block.fields, FIELDS_PER_SECTION).map((fields, index) =>
        index === 0 ? { ...block, fields } : { type: 'section', fields }
      );
    }
    default:
      return [block];
  }
};
