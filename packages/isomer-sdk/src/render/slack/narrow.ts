/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackBlock, SlackRichTextBlockElement } from './blocks';

/** The `SlackBlock` whose `type` is `TType`, such as `SlackBlockOf<'section'>`. */
export type SlackBlockOf<TType extends SlackBlock['type']> = Extract<
  SlackBlock,
  { type: TType }
>;

type SlackNarrowableElement =
  | SlackBlockOf<'actions'>['elements'][number]
  | NonNullable<SlackBlockOf<'section'>['accessory']>
  | SlackRichTextBlockElement;

/**
 * The element whose `type` is `TType`, among an `actions` block's elements, a `section`'s accessory, and a `rich_text` block's elements.
 *
 * @example `SlackElementOf<'button'>`, `SlackElementOf<'rich_text_preformatted'>`.
 */
export type SlackElementOf<TType extends SlackNarrowableElement['type']> =
  Extract<SlackNarrowableElement, { type: TType }>;
