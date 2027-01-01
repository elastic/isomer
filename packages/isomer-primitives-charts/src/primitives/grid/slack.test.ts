/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { SlackBlock } from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../../pack';
import type { UnsupportedNode } from '../unsupported/schema';

import type { GridNode, GridPanel, GridSection } from './schema';

// Kibana's grid (`@kbn/grid-layout`) settles a section with
// `resolveGridSection`, orders it with `comparePanel` (row, then column) and
// draws a panel across columns `x` to `x + w` of 48.

const runtime = createIsomerRuntime({ packs: [chartsPack] });

const panel = (
  title: string,
  x: number,
  y: number,
  w: number,
  h: number
): GridPanel => {
  const node: UnsupportedNode = { type: 'unsupported', title, reason: title };
  return { title, x, y, w, h, node };
};

const render = (
  panels: GridPanel[],
  sections?: GridSection[]
): readonly SlackBlock[] => {
  const grid: GridNode = {
    type: 'grid',
    slack: { layout: 'sideBySide' },
    panels,
    ...(sections && { sections }),
  };
  return runtime.surfaces.slack.render(
    { type: 'composition', body: [grid] },
    { heading: false }
  ).blocks;
};

const titleOf = (block: SlackBlock): string | undefined =>
  'title' in block && block.title && typeof block.title === 'object'
    ? (block.title as { text: string }).text
    : 'text' in block && block.text && typeof block.text === 'object'
      ? (block.text as { text: string }).text
      : undefined;

/** Each layout row as its items' titles, with any width, and any other block as its title. */
const rows = (blocks: readonly SlackBlock[]) =>
  blocks.flatMap<string | undefined | (string | undefined)[]>((block) =>
    block.type === 'layout'
      ? block.rows.map(({ items }) =>
          items.map(({ block: item, width }) =>
            width ? `${titleOf(item)}:${width}` : titleOf(item)
          )
        )
      : [block.type === 'divider' ? '---' : titleOf(block)]
  );

describe('grid on Slack side by side', () => {
  it('places staggered panels whose rows overlap side by side', () => {
    // A spans rows 0–4 beside C (0–2) and B (2–6); Kibana draws all three
    // beside one another. Panels sharing a `y` alone would leave B apart.
    expect(
      rows(
        render([
          panel('A', 0, 0, 24, 4),
          panel('B', 24, 2, 24, 4),
          panel('C', 24, 0, 24, 2),
        ])
      )
    ).toEqual([['A', 'C', 'B']]);
  });

  it('starts a new row at a panel that only touches the one above', () => {
    // `collides` in resolve_grid_section.ts: `row + height <= other.row` is apart.
    expect(
      rows(
        render([
          panel('A', 0, 0, 24, 4),
          panel('Above B', 24, 0, 24, 4),
          panel('B', 24, 4, 24, 4),
        ])
      )
    ).toEqual([['A', 'Above B'], ['B']]);
  });

  it('keeps panels of different heights on the same rows together', () => {
    // Each panel spans `h` rows from its own (grid_panel.tsx), so Short sits beside Tall's top.
    expect(
      rows(
        render([
          panel('Tall', 0, 0, 24, 10),
          panel('Short', 24, 0, 24, 2),
          panel('Below', 0, 10, 48, 4),
        ])
      )
    ).toEqual([['Tall', 'Short'], ['Below']]);
  });

  it('settles a floating panel up before grouping, as Kibana compacts a saved layout', () => {
    // `GridLayout` resolves every section of its `layout` prop
    // (grid_layout.tsx), and `compactGridSection` raises each panel to the
    // first row it would collide above, so B rises to row 0 beside A.
    expect(
      rows(render([panel('A', 0, 0, 24, 4), panel('B', 24, 9, 24, 4)]))
    ).toEqual([['A', 'B']]);
  });

  it('moves an overlapping panel below the one before it', () => {
    // `resolvePanelCollisions` pushes the later panel in `comparePanel` order down.
    expect(
      rows(render([panel('Second', 0, 2, 48, 4), panel('First', 0, 0, 48, 4)]))
    ).toEqual([['First'], ['Second']]);
  });

  it('orders a row by row, then column, as `comparePanel` does', () => {
    expect(
      rows(
        render([
          panel('Right', 32, 0, 16, 4),
          panel('Left', 0, 0, 16, 4),
          panel('Middle', 16, 0, 16, 4),
        ])
      )
    ).toEqual([['Left', 'Middle', 'Right']]);
  });

  it('carries panels past three across into the next row', () => {
    // Kibana sets four side by side; Slack's layout row holds three, so the fourth carries over.
    expect(
      rows(
        render(
          ['A', 'B', 'C', 'D'].map((title, index) =>
            panel(title, index * 12, 0, 12, 4)
          )
        )
      )
    ).toEqual([['A', 'B', 'C'], ['D']]);
  });

  it("weighs each panel's width by its `w` against the narrowest", () => {
    // A panel is `w` of 48 columns (grid_panel.tsx), so 12 beside 36 is 1:3.
    expect(
      rows(
        render([
          panel('Quarter', 0, 0, 12, 4),
          panel('Rest', 12, 0, 36, 4),
          panel('Half', 0, 4, 24, 4),
          panel('Other half', 24, 4, 24, 4),
          panel('Third', 0, 8, 16, 4),
          panel('Two thirds', 16, 8, 32, 4),
        ])
      )
    ).toEqual([
      ['Quarter:narrow', 'Rest:wide'],
      ['Half', 'Other half'],
      ['Third:narrow', 'Two thirds:standard'],
    ]);
  });

  it("heads a section's panels with its title, settled from the section's top", () => {
    // Section panels' rows are relative to the section (`transformDashboardLayoutToGridLayout`).
    expect(
      rows(
        render(
          [panel('Top', 0, 0, 48, 4)],
          [
            {
              title: 'Details',
              y: 4,
              panels: [
                panel('Left', 0, 3, 24, 4),
                panel('Right', 24, 0, 24, 4),
              ],
            },
          ]
        )
      )
    ).toEqual([['Top'], 'Details', ['Left', 'Right']]);
  });

  it('places a top-level panel below a section after it, in a layout of its own past a divider', () => {
    // Panels and sections sort together by row (`getLayoutInOrder` in resolve_grid_section.ts);
    // Kibana closes a section with its footer (grid_section_footer.tsx), so a divider ends it here.
    expect(
      rows(
        render(
          [panel('Top', 0, 0, 48, 4), panel('After', 0, 20, 48, 4)],
          [{ title: 'Details', y: 4, panels: [panel('Inside', 0, 0, 48, 4)] }]
        )
      )
    ).toEqual([['Top'], 'Details', ['Inside'], '---', ['After']]);
  });

  it('shows a collapsed section as its title alone', () => {
    // A collapsed section draws its header and no panels (grid_layout.tsx).
    const blocks = render(
      [panel('Top', 0, 0, 48, 4)],
      [
        {
          title: 'Hidden',
          y: 4,
          collapsed: true,
          panels: [panel('Inside', 0, 0, 48, 4)],
        },
      ]
    );
    expect(rows(blocks)).toEqual([['Top'], 'Hidden']);
    expect(JSON.stringify(blocks)).not.toContain('Inside');
  });
});
