/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnsupportedNode } from '../unsupported/schema';

import type { GridNode } from './schema';

export const note = (title: string): UnsupportedNode => ({
  type: 'unsupported',
  title,
  reason: `${title} reason`,
});

// Array order differs from reading order everywhere it can.
export const sectioned: GridNode = {
  type: 'grid',
  title: 'Board',
  panels: [
    { title: 'Right', x: 24, y: 0, w: 24, h: 4, node: note('R') },
    { title: 'Below', x: 0, y: 4, w: 48, h: 2, node: note('B') },
    { title: 'Left', x: 0, y: 0, w: 24, h: 4, node: note('L') },
  ],
  sections: [
    {
      title: 'Closed',
      collapsed: true,
      y: 20,
      panels: [{ title: 'Hidden', x: 0, y: 0, w: 48, h: 4, node: note('H') }],
    },
    {
      title: 'Open',
      y: 6,
      panels: [{ title: 'Inside', x: 0, y: 0, w: 48, h: 3, node: note('I') }],
    },
  ],
};
