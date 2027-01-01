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

import type { GridNode, GridPanel } from './schema';

// Kibana closes each section with a footer (`grid_section_footer.tsx`, pushed
// after the section's panels in grid_layout.tsx), so top-level panels after a
// section never read as its own.

const { surfaces } = createIsomerRuntime({ packs: [chartsPack] });

const panel = (title: string, y: number): GridPanel => {
  const node: UnsupportedNode = { type: 'unsupported', title, reason: title };
  return { title, x: 0, y, w: 48, h: 4, node };
};

const after = (layout?: 'sideBySide'): GridNode => ({
  type: 'grid',
  ...(layout && { slack: { layout } }),
  panels: [panel('Top', 0), panel('After', 20)],
  sections: [
    { title: 'Details', y: 4, panels: [panel('Inside', 0)] },
    { title: 'Closed', y: 8, collapsed: true, panels: [panel('Hidden', 0)] },
  ],
});

const leading: GridNode = {
  type: 'grid',
  panels: [panel('Top', 0), panel('Next', 4)],
  sections: [{ title: 'Details', y: 8, panels: [panel('Inside', 0)] }],
};

const view = (node: GridNode) => ({
  type: 'composition' as const,
  body: [node],
});

describe('a top-level run after a section', () => {
  it('follows a thematic break in Markdown', () => {
    const markdown = surfaces.markdown.render(view(after()));
    expect(markdown).toMatch(/### Closed\n\n---\n\n#### After/);
  });

  it('follows a rule in text', () => {
    const text = surfaces.text.render(view(after()));
    expect(text).toMatch(/CLOSED\n\n---\n\nAfter/);
  });

  it('follows a divider on Slack, side by side', () => {
    const { blocks } = surfaces.slack.render(view(after('sideBySide')), {
      heading: false,
    });
    expect(blocks.map(({ type }) => type).slice(-2)).toEqual([
      'divider',
      'layout',
    ]);
  });

  it('leaves a grid whose top-level panels come first without a rule', () => {
    expect(surfaces.markdown.render(view(leading))).not.toContain('---');
    expect(surfaces.text.render(view(leading))).not.toContain('---');
    for (const layout of ['stacked', 'sideBySide'] as const) {
      expect(
        surfaces.slack
          .render(view({ ...leading, slack: { layout } }), { heading: false })
          .blocks.map(({ type }) => type)
      ).not.toContain('divider');
    }
  });
});
