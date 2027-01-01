/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../../pack';
import type { UnsupportedNode } from '../unsupported/schema';

import { sectioned } from './grid.fixtures';
import { GRID_GEOMETRY, gridSnapshotHeight, rowsHeight } from './layout';
import type { GridNode } from './schema';

const node: UnsupportedNode = {
  type: 'unsupported',
  title: 'Map',
  reason: 'Not supported',
};

// B floats nine rows below A; Kibana's grid compacts a layout it is given
// (`GridLayout` runs `resolveGridSection` on it), so B draws at row 0.
const floating: GridNode = {
  type: 'grid',
  panels: [
    { x: 0, y: 0, w: 24, h: 4, node },
    { x: 24, y: 9, w: 24, h: 4, node },
  ],
};

describe('a grid on its columns', () => {
  it('measures its settled rows', () => {
    expect(gridSnapshotHeight(floating)).toBe(rowsHeight(4));
  });

  it('measures a top-level panel below a section as a block of its own', () => {
    // Each run of panels between sections settles from its first row (`getOrderedLayout` in conversions.ts).
    const { headerHeight, sectionGap } = GRID_GEOMETRY;
    expect(
      gridSnapshotHeight({
        type: 'grid',
        panels: [
          { x: 0, y: 0, w: 48, h: 4, node },
          { x: 0, y: 20, w: 48, h: 4, node },
        ],
        sections: [
          { title: 'S', y: 4, panels: [{ x: 0, y: 0, w: 48, h: 4, node }] },
        ],
      })
    ).toBe(
      rowsHeight(4) +
        sectionGap +
        (headerHeight + sectionGap / 2 + rowsHeight(4)) +
        sectionGap +
        rowsHeight(4)
    );
  });

  it('draws each panel at its settled row', () => {
    const { html } = createIsomerRuntime({
      packs: [chartsPack],
    }).surfaces.html.render(
      { type: 'composition', body: [floating] },
      { css: 'separate' }
    );
    expect(html).not.toContain('10 / span 4');
    expect(html.split('1 / span 4').length - 1).toBe(2);
  });
});

describe('a grid that fails its schema', () => {
  it('reports panels far past the last column instead of scanning to them', () => {
    // `x` too large for `column++` to advance, and `w` too wide to scan.
    const invalid: GridNode = {
      type: 'grid',
      panels: [
        { x: 2 ** 53, y: 0, w: 16, h: 1, node },
        { x: 0, y: 0, w: 1e12, h: 1, node },
      ],
    };
    const { errors } = createIsomerRuntime({ packs: [chartsPack] }).validate({
      type: 'composition',
      body: [invalid],
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('a grid’s snapshot height', () => {
  it('estimates its snapshot height from its rows and sections', () => {
    // Title 24; top panels 6 rows: 6×20 + 5×8 = 160; open section: header 24
    // + 8 + 3 rows (3×20 + 2×8 = 76); closed section: header 24; 3 gaps × 16.
    expect(gridSnapshotHeight(sectioned)).toBe(
      24 + 160 + (24 + 8 + 76) + 24 + 3 * 16
    );
  });

  it('estimates one column, each panel as tall as its rows, below 768 px', () => {
    // Title 24; top panels stacked in reading order, 4, 4 and 2 rows:
    // 104 + 8 + 104 + 8 + 48 = 272; open section: header 24 + 8 + 3 rows (76);
    // closed section: header 24; 3 gaps × 16.
    expect(gridSnapshotHeight(sectioned, { width: 767 })).toBe(
      24 + 272 + (24 + 8 + 76) + 24 + 3 * 16
    );
    expect(gridSnapshotHeight(sectioned, { width: 768 })).toBe(
      gridSnapshotHeight(sectioned)
    );
  });

  it('counts its description line in its snapshot height', () => {
    expect(
      gridSnapshotHeight({ ...sectioned, description: 'About the board' })
    ).toBe(gridSnapshotHeight(sectioned) + 18);
  });
});

describe('a grid with more panels than a call takes arguments', () => {
  it('still measures its height', () => {
    const snapshotHeight = chartsPack.primitives.find(
      ({ type }) => type === 'grid'
    )!.metrics?.snapshotHeight as (node: GridNode, env: object) => number;
    const node: GridNode = {
      type: 'grid',
      panels: Array.from({ length: 200_000 }, (_, y) => ({
        x: 0,
        y,
        w: 12,
        h: 1,
        node: { type: 'unsupported', title: 'Map', reason: 'Not supported' },
      })),
    };
    // 200,000 rows of 20 px with an 8 px gap between them.
    expect(snapshotHeight(node, {})).toBe(200_000 * 20 + 199_999 * 8);
  });
});
