/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { childNode, z } from '@elastic/isomer-sdk';

import { slideStackSpacings } from '../../theme/variants';
import { contentNode } from '../cross_field';

/** Zod schema for {@link SlideStackLayoutNode}. */
export const schema = z
  .object({
    type: z.literal('slideStackLayout'),
    spacing: z
      .enum(slideStackSpacings)
      .describe(
        'Gap between items: `tight` 24px, `normal` 48px, `loose` 72px. Defaults to `normal`.'
      )
      .optional(),
    items: z
      .array(contentNode(childNode()))
      .min(1)
      .describe(
        'Nodes from top to bottom. At least one. Only useful in a one-node slot or for its spacing; the slide body and a slideSplitLayout pane already stack.'
      ),
  })
  .strict();
