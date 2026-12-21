/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { examples } from './examples';
import { type GridNode, gridReadingOrder } from './schema';

// Kibana's grid orders panels by row, then column (`comparePanel` in
// `@kbn/grid-layout`), and draws sections after the panels outside them.

const node = (name: string): GridNode => {
  const found = examples.find((example) => example.name === name);
  if (!found) {
    throw new Error(`no grid example named ${name}`);
  }
  return found.node;
};

describe('gridReadingOrder', () => {
  it('orders top-level panels by row, then column, before sections by row', () => {
    expect(
      gridReadingOrder(node('Sections')).map(({ path, section }) => [
        path,
        section?.id,
      ])
    ).toEqual([
      ['panels[1].node', undefined],
      ['panels[0].node', undefined],
      ['sections[1].panels[0].node', 'details'],
      ['sections[1].panels[1].node', 'details'],
      ['sections[0].panels[0].node', 'later'],
    ]);
  });

  it('orders by settled row, as Kibana orders its one-column view after compacting', () => {
    // `GridLayout` resolves the layout it is given, then lists panels by
    // `getPanelKeysInOrder`, the order its mobile view flows in.
    const panel = (id: string, x: number, y: number, h: number) => ({
      id,
      x,
      y,
      w: 24,
      h,
      node: { type: 'unsupported' },
    });
    expect(
      gridReadingOrder({
        panels: [
          panel('raised', 0, 6, 4),
          panel('right', 24, 2, 4),
          panel('top', 24, 0, 2),
        ],
      }).map(({ panel: { id }, row }) => [id, row])
    ).toEqual([
      ['raised', 0],
      ['top', 0],
      ['right', 2],
    ]);
  });

  it('reads a top-level panel below a section after it, settled in a block of its own', () => {
    // `getLayoutInOrder` sorts panels and sections together by row
    // (resolve_grid_section.ts), and `getOrderedLayout` gives each run of
    // panels between sections its own main section, settled from its first
    // row (conversions.ts). A tie sorts as 0, and the dashboard lists
    // sections before panels (`transformDashboardLayoutToGridLayout`), so a
    // panel at a section's `y` follows it.
    const panel = (id: string, y: number) => ({
      id,
      x: 0,
      y,
      w: 48,
      h: 4,
      node: { type: 'unsupported' },
    });
    expect(
      gridReadingOrder({
        panels: [panel('after', 30), panel('tied', 10), panel('first', 0)],
        sections: [{ title: 'S', y: 10, panels: [panel('inside', 0)] }],
      }).map(({ panel: { id }, row, section }) => [id, row, section?.title])
    ).toEqual([
      ['first', 0, undefined],
      ['inside', 0, 'S'],
      ['tied', 0, undefined],
      ['after', 4, undefined],
    ]);
  });

  it('keeps array order for panels at the same position', () => {
    const panel = (id: string) => ({
      id,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      node: { type: 'unsupported' },
    });
    expect(
      gridReadingOrder({
        panels: [panel('first'), panel('second')],
      }).map(({ panel: { id } }) => id)
    ).toEqual(['first', 'second']);
  });
});
