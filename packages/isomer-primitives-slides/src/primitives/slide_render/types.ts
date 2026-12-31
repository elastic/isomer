/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNodeOf } from '@elastic/isomer-sdk';

import type { schema } from './schema';

/** Another slide, or loose slide nodes, as one surface draws them. */
export type SlideRenderNode = PrimitiveNodeOf<'slideRender', typeof schema>;
