/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNodeOf } from '@elastic/isomer-sdk';

import type { schema } from './schema';

/** The deck's opening slide, with an optional node beside it. Sits in an inverse frame. */
export type TitleSlideNode = PrimitiveNodeOf<'titleSlide', typeof schema>;

/** A dictionary-style line explaining the title's name. */
export type TitleDefinition = NonNullable<TitleSlideNode['definition']>;
