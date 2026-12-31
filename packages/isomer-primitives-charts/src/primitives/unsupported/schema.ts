/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type PrimitiveNodeOf,
  primitiveNodeSchema,
  requiredString,
  z,
} from '@elastic/isomer-sdk/schema';

import { navigationHrefSchema, provenanceSchema } from '../../schema';

/** A visible placeholder for content that could not be materialized or rendered. */
export const schema = z
  .object({
    title: requiredString().describe('The title of what could not be shown.'),
    reason: requiredString().describe(
      'Why it could not be shown, in words a reader understands.'
    ),
    link: z
      .strictObject({
        href: navigationHrefSchema,
        label: requiredString(),
      })
      .optional()
      .describe('Where to see it instead, such as "Open in Kibana".'),
    source: provenanceSchema.optional(),
  })
  .describe(
    'A visible placeholder for something that could not be materialized or rendered, so nothing is dropped or approximated silently.'
  );

/**
 * The `unsupported` node schema as a composition validates it: `type` first, `id`
 * and `surfaces`, and closed to unknown keys.
 */
export const nodeSchema = primitiveNodeSchema('unsupported', schema);

/** A validated `unsupported` node. */
export type UnsupportedNode = PrimitiveNodeOf<'unsupported', typeof schema>;
