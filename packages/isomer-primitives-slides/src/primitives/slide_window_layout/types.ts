/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNodeOf } from '@elastic/isomer-sdk';

import type { schema } from './schema';

/** Slide content in one app's title bar. */
export type SlideWindowLayoutNode = PrimitiveNodeOf<
  'slideWindowLayout',
  typeof schema
>;

/** A node in a window's body. Validation rejects a nested window or a frame. */
export type SlideWindowChild = SlideWindowLayoutNode['body'][number];
