/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNodeOf } from '@elastic/isomer-sdk';

import type { schema } from './schema';

/** Fixed 16:9 root: body plus a one-line footer. The document's sole body node. */
export type SlideFrameNode = PrimitiveNodeOf<'slideFrame', typeof schema>;

/** One line under the slide: deck name, section, and address. */
export type SlideFooter = NonNullable<SlideFrameNode['footer']>;
