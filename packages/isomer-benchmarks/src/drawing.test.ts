/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement, Fragment } from 'react';
import { describe, expect, it } from 'vitest';

import { drawingHasContent } from './drawing';

describe('drawingHasContent', () => {
  it.each(
    [
      null,
      undefined,
      false,
      true,
      '',
      [],
      [null, '', []],
      createElement(Fragment, null, []),
    ].map((drawing) => ({ drawing }))
  )('ignores an empty React result %#', ({ drawing }) => {
    expect(drawingHasContent(drawing)).toBe(false);
  });
  it.each(
    [
      0,
      BigInt(0),
      BigInt(42),
      'chart',
      ['chart'],
      createElement('svg'),
      createElement(Fragment, null, 'chart'),
    ].map((drawing) => ({ drawing }))
  )('counts a renderable result %#', ({ drawing }) => {
    expect(drawingHasContent(drawing)).toBe(true);
  });
});
