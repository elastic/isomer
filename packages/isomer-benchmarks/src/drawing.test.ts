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
  it.each([
    null,
    undefined,
    false,
    true,
    '',
    [],
    [null, '', []],
    createElement(Fragment, null, []),
  ])('ignores an empty React result: %j', (drawing) => {
    expect(drawingHasContent(drawing)).toBe(false);
  });
  it.each([
    0,
    'chart',
    ['chart'],
    createElement('svg'),
    createElement(Fragment, null, 'chart'),
  ])('counts a renderable result: %j', (drawing) => {
    expect(drawingHasContent(drawing)).toBe(true);
  });
});
