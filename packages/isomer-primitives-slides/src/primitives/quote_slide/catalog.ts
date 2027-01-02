/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveCatalogInput } from '@elastic/isomer-sdk';

import type { QuoteSlideNode } from './schema';

/** Agent-facing catalog entry for {@link QuoteSlideNode}. */
export const catalog = {
  name: 'Quote slide',
  purpose:
    'Let a customer, a colleague, or a document make the point in their own words, with the source named.',
  useWhen: [
    'Someone else’s words carry more weight than a paraphrase would.',
    'A slide should pause on one piece of evidence from a person or a source.',
  ],
  avoidWhen: [
    'The sentence is your own claim; use statementSlide.',
    'Several people speak in turn; use slideTranscript.',
    'The source is a report or dataset behind the slide’s figures; cite it with slideSource.',
  ],
} satisfies PrimitiveCatalogInput<QuoteSlideNode>;
