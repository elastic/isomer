/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import { slideDeckFrame, slidesPack } from '../../pack';

import { example, examples } from './examples';
import { slideStackLayoutPrimitive } from './index';

const { schema } = slideStackLayoutPrimitive;

const runtime = createIsomerRuntime({
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
});

const compose = (node: PrimitiveNode): Composition => ({
  type: 'view',
  body: [{ type: 'slideFrame', body: [node] } as PrimitiveNode],
});

describe('slideStackLayout', () => {
  it('holds at least one item', () => {
    expect(schema.safeParse({ ...example, items: [] }).success).toBe(false);
    expect(examples.every((node) => schema.safeParse(node).success)).toBe(true);
  });

  it('walks its items', () => {
    expect(
      slideStackLayoutPrimitive.children?.(example).map(({ path }) => path)
    ).toEqual(['items[0]', 'items[1]']);
  });

  it('renders each item in order on every surface', () => {
    const composition = compose(example);
    for (const output of [
      runtime.surfaces.text.render(composition),
      runtime.surfaces.markdown.render(composition),
      JSON.stringify(runtime.surfaces.slack.render(composition).blocks),
    ]) {
      expect(output.indexOf('Saved carts')).toBeLessThan(
        output.indexOf('npm run release')
      );
    }
  });

  it('reports an invalid item at its index', () => {
    const { errors } = runtime.validate(
      compose({
        ...example,
        items: [example.items[0], { type: 'slideCode', text: '' }],
      } as PrimitiveNode)
    );
    expect(errors.map(({ path }) => path)).toContain(
      'body[0].body[0].items[1].text'
    );
  });
});
