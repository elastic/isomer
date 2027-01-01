/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { examples } from '../primitives/metric/examples';
import { nodeSchema } from '../primitives/metric/schema';

import { catalogEntry } from './catalog_entry';

const catalog = { purpose: 'A metric', useWhen: [], avoidWhen: [] };

describe('catalogEntry', () => {
  it('rejects a missing example with the SDK error', () => {
    expect(() => catalogEntry(nodeSchema, catalog, [])).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'MISSING_PRIMITIVE_EXAMPLE',
      })
    );
  });

  it('rejects a catalog example with a different type', () => {
    expect(() =>
      catalogEntry(
        nodeSchema,
        { ...catalog, example: { type: 'other' } } as never,
        examples
      )
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'PRIMITIVE_TYPE_MISMATCH',
      })
    );
  });

  it('rejects a different catalog type', () => {
    expect(() =>
      catalogEntry(nodeSchema, { ...catalog, type: 'other' } as never, examples)
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'PRIMITIVE_TYPE_MISMATCH',
      })
    );
  });

  it('uses the first example or completes an explicit example', () => {
    expect(catalogEntry(nodeSchema, catalog, examples).example).toEqual(
      examples[0]!.node
    );
    const { type: _type, ...example } = examples[0]!.node;
    expect(
      catalogEntry(nodeSchema, { ...catalog, example }, []).example
    ).toEqual(examples[0]!.node);
    expect(
      catalogEntry(nodeSchema, { ...catalog, example: examples[0]!.node }, [])
        .example
    ).toBe(examples[0]!.node);
  });
});
