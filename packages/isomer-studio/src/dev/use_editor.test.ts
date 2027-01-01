/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseCompositionJson } from './use_editor';

describe('parseCompositionJson', () => {
  it('names the rename for a pre-0.8 root instead of reading it as a node', () => {
    expect(() =>
      parseCompositionJson(
        JSON.stringify({
          type: 'view',
          title: 'Old',
          body: [{ type: 'divider' }],
        })
      )
    ).toThrow(
      'The root `type` is "view", which 0.8 renamed; change it to "composition".'
    );
  });

  it('still reads a bare node of another type as the body', () => {
    expect(
      parseCompositionJson(JSON.stringify({ type: 'divider' })).nodes
    ).toEqual([{ type: 'divider' }]);
  });
});
