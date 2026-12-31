/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveCatalogInput } from '@elastic/isomer-sdk';

import type { SlideHeadingNode } from './schema';

/** Agent-facing catalog entry for {@link SlideHeadingNode}. */
export const catalog = {
  name: 'Heading',
  purpose:
    'State what a content slide proves, as a one-line claim with an optional supporting sentence.',
  useWhen: [
    'Opening a page-tone content slide that has a body below the claim.',
    'The audience should get the point of the slide before reading its body.',
  ],
  avoidWhen: [
    'The slide opens the deck; use titleSlide in an inverse frame.',
    'The slide opens a section; use sectionSlide in an inverse frame.',
    'The slide closes the deck; use closingSlide in an inverse frame.',
    'The whole slide is one sentence with nothing under it; use statementSlide.',
    'The point is someone else’s words; use quoteSlide.',
  ],
} satisfies PrimitiveCatalogInput<SlideHeadingNode>;
