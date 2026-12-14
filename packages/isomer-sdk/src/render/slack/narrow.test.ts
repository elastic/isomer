/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expectTypeOf, it } from 'vitest';

import type { SlackBlock, SlackRichTextBlockElement } from './blocks';
import type { SlackBlockOf, SlackElementOf } from './narrow';

describe('SlackBlockOf', () => {
  it('narrows the union to the block of that type', () => {
    expectTypeOf<SlackBlockOf<'section'>['type']>().toEqualTypeOf<'section'>();
    expectTypeOf<SlackBlockOf<'section'>>().toExtend<SlackBlock>();
    expectTypeOf<SlackBlockOf<'divider'>>().not.toExtend<
      SlackBlockOf<'section'>
    >();
    expectTypeOf<SlackBlockOf<'actions'>['elements']>().toBeArray();
  });

  it('rejects a type that is not a block', () => {
    // @ts-expect-error `button` is an element, not a block.
    expectTypeOf<SlackBlockOf<'button'>>().toBeNever();
  });
});

describe('SlackElementOf', () => {
  it('narrows an actions element', () => {
    expectTypeOf<SlackElementOf<'button'>['type']>().toEqualTypeOf<'button'>();
    expectTypeOf<SlackElementOf<'button'>>().toExtend<
      SlackBlockOf<'actions'>['elements'][number]
    >();
    expectTypeOf<SlackElementOf<'button'>>().not.toExtend<
      SlackElementOf<'overflow'>
    >();
  });

  it('narrows a rich_text element', () => {
    expectTypeOf<
      SlackElementOf<'rich_text_preformatted'>['type']
    >().toEqualTypeOf<'rich_text_preformatted'>();
    expectTypeOf<
      SlackElementOf<'rich_text_preformatted'>
    >().toExtend<SlackRichTextBlockElement>();
    expectTypeOf<SlackElementOf<'rich_text_quote'>>().not.toExtend<
      SlackElementOf<'rich_text_preformatted'>
    >();
  });

  it('reaches a section accessory', () => {
    expectTypeOf<SlackElementOf<'image'>['type']>().toEqualTypeOf<'image'>();
  });

  it('rejects a block type', () => {
    // @ts-expect-error `section` is a block, not an element.
    expectTypeOf<SlackElementOf<'section'>>().toBeNever();
  });
});
