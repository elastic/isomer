/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNodeOf } from '@elastic/isomer-sdk';

import type { schema } from './schema';

/** One body as several surfaces render it, in a grid. */
export type SlideRenderGridNode = PrimitiveNodeOf<
  'slideRenderGrid',
  typeof schema
>;

/** One surface in a {@link SlideRenderGridNode}. */
export type SlideRenderGridTile = SlideRenderGridNode['tiles'][number];
