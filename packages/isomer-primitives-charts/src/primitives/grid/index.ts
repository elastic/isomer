/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import {
  IsomerError,
  type PrimitiveNode,
  unresolvedBodyNodeSchema,
  z,
} from '@elastic/isomer-sdk';
import {
  type AuthorChildContext,
  fromChildren,
} from '@elastic/isomer-sdk/author';
import { type MarkdownContent, md } from '@elastic/isomer-sdk/markdown';
import {
  markdownContentToSlackBlocks,
  type SlackBlock,
  slackContainer,
  slackLayout,
  type SlackLayoutCell,
} from '@elastic/isomer-sdk/slack';

import { definePrimitive } from '../define';

import { catalog } from './catalog';
import { examples } from './examples';
import { icon } from './icon';
import { type Block, blocksOf, gridSnapshotHeight, shown } from './layout';
import { react } from './react';
import {
  GRID_PANELS_DESCRIPTION,
  GRID_SECTION_PANELS_DESCRIPTION,
  gridCheck,
  type GridNode,
  gridObjectWith,
  type GridPanel,
  gridPanelSchema,
  type GridReadingEntry,
  gridReadingOrder,
  gridSchemaFor,
  gridSectionSchema,
} from './schema';

export { catalog as gridCatalog } from './catalog';
export { examples as gridExamples } from './examples';
export { GRID_GEOMETRY } from './layout';
export {
  type GridNode,
  type GridPanel,
  type GridReadingEntry,
  type GridSection,
  GRID_COLUMNS,
  GRID_RULES,
  GRID_SINGLE_COLUMN_BELOW,
  gridReadingOrder,
  schema as gridSchema,
  gridSchemaFor,
} from './schema';

// A run of top-level panels after a section has no title, so a rule ends the section above it.
const followsSection = (block: Block, index: number): boolean =>
  !block.section && index > 0;

const THEMATIC_BREAK = md.authored('---');
const DIVIDER: SlackBlock = { type: 'divider' };

const text = (
  node: GridNode,
  renderText: (node: PrimitiveNode) => string
): string =>
  [
    ...(node.title || node.description
      ? [[node.title, node.description].filter(Boolean).join('\n')]
      : []),
    ...blocksOf(node).flatMap((block, index) => [
      ...(block.section ? [block.section.title.toUpperCase()] : []),
      ...(followsSection(block, index) ? ['---'] : []),
      ...shown(block).map(({ panel }) =>
        [panel.title, panel.description, renderText(panel.node)]
          .filter((part) => part !== undefined && part !== '')
          .join('\n')
      ),
    ]),
  ]
    .filter((part) => part !== '')
    .join('\n\n');

const markdown = (
  node: GridNode,
  renderMarkdown: (node: PrimitiveNode) => MarkdownContent
): MarkdownContent => [
  ...(node.title ? [md.heading(2, node.title)] : []),
  ...(node.description ? [md.paragraph(node.description)] : []),
  ...blocksOf(node).flatMap((block, index) => [
    ...(block.section ? [md.heading(3, block.section.title)] : []),
    ...(followsSection(block, index) ? [THEMATIC_BREAK] : []),
    ...shown(block).flatMap(({ panel }) => [
      ...(panel.title ? [md.heading(4, panel.title)] : []),
      ...(panel.description
        ? [md.paragraph(md.emphasis(panel.description))]
        : []),
      renderMarkdown(panel.node),
    ]),
  ]),
];

const header = (text: string, level: 2 | 3 | 4): SlackBlock => ({
  type: 'header',
  level,
  text: { type: 'plain_text', text, emoji: true },
});

const panelDescription = (description: string | undefined): SlackBlock[] =>
  description
    ? markdownContentToSlackBlocks(md.paragraph(md.emphasis(description)))
    : [];

// Sections become containers; panel titles are headers inside them, since a
// container nested in another is unwrapped and would lose its title.
const stacked = (
  block: Block,
  renderSlack: (node: PrimitiveNode) => readonly SlackBlock[]
): SlackBlock[] => {
  const panels = shown(block).flatMap(({ panel }) => [
    ...(panel.title ? [header(panel.title, 4)] : []),
    ...panelDescription(panel.description),
    ...renderSlack(panel.node),
  ]);
  return block.section
    ? slackContainer(block.section.title, panels, { fallbackLevel: 3 })
    : panels;
};

type Width = NonNullable<SlackLayoutCell['width']>;
const WIDTHS: readonly Width[] = ['narrow', 'standard', 'wide'];

// Each panel's `w` against the narrowest in its row, as Slack's 1:2:3 weights.
const widths = (ws: readonly number[]): (Width | undefined)[] => {
  const narrowest = Math.min(...ws);
  return ws.every((w) => w === narrowest)
    ? ws.map(() => undefined)
    : ws.map((w) => WIDTHS[Math.min(Math.round(w / narrowest), 3) - 1]);
};

// Panels whose settled rows overlap sit side by side, as Kibana's grid draws them.
const bands = (entries: readonly GridReadingEntry[]): GridPanel[][] => {
  const out: GridPanel[][] = [];
  let bottom = 0;
  for (const { panel, row } of entries) {
    if (row < bottom) {
      out.at(-1)!.push(panel);
    } else {
      out.push([panel]);
    }
    bottom = Math.max(bottom, row + panel.h);
  }
  return out;
};

// A section's title heads its layouts.
const sideBySide = (
  block: Block,
  label: string,
  renderSlack: (node: PrimitiveNode) => readonly SlackBlock[]
): SlackBlock[] => {
  const rows = bands(shown(block));
  return [
    ...(block.section ? [header(block.section.title, 3)] : []),
    ...slackLayout(
      block.section?.title ?? label,
      rows.map((panels) => {
        const shares = widths(panels.map(({ w }) => w));
        return panels.map((panel, index): SlackLayoutCell => {
          const width = shares[index];
          return {
            blocks: [
              ...panelDescription(panel.description),
              ...renderSlack(panel.node),
            ],
            ...(panel.title && { title: panel.title }),
            ...(width && { width }),
          };
        });
      }),
      { fallbackLevel: 4 }
    ),
  ];
};

const slack = (
  node: GridNode,
  renderSlack: (node: PrimitiveNode) => readonly SlackBlock[]
): SlackBlock[] => [
  ...(node.title ? [header(node.title, 2)] : []),
  ...(node.description
    ? markdownContentToSlackBlocks(md.paragraph(node.description))
    : []),
  ...blocksOf(node).flatMap((block, index) => [
    ...(followsSection(block, index) ? [DIVIDER] : []),
    ...(node.slack?.layout === 'sideBySide'
      ? sideBySide(block, node.title ?? 'Panels', renderSlack)
      : stacked(block, renderSlack)),
  ]),
];

// `<Grid.Panel>` takes its node as its one child element, or as the `node` prop.
const panelItem = (
  { children, node, ...panel }: { children?: ReactNode; node?: unknown },
  { parseChildren }: AuthorChildContext
): unknown => {
  if (node !== undefined) {
    return { ...panel, node };
  }
  const nodes = parseChildren(children);
  if (nodes.length !== 1) {
    throw new IsomerError(
      'UNEXPECTED_CHILDREN',
      `<Grid.Panel> takes one node, not ${nodes.length}.`
    );
  }
  return { ...panel, node: nodes[0] };
};

const authoredSchema = (() => {
  const panel = gridPanelSchema<z.ZodType<PrimitiveNode>>(
    unresolvedBodyNodeSchema
  );
  // Sections share one `Panel` member, so both lists share its brand.
  const propsSchema = panel.partial({ node: true });
  const panels = (description: string) =>
    fromChildren('panel', z.array(panel).describe(description), {
      propsSchema,
      toItem: panelItem,
    });
  return gridObjectWith(
    panels(GRID_PANELS_DESCRIPTION),
    fromChildren(
      'section',
      z.array(gridSectionSchema(panels(GRID_SECTION_PANELS_DESCRIPTION)))
    )
  ).check(gridCheck);
})();

/** Panels on a 48-column grid; one column, in reading order, below the threshold width. */
export const gridPrimitive = definePrimitive<GridNode, typeof authoredSchema>({
  type: 'grid',
  catalog,
  icon,
  examples,
  schema: authoredSchema,
  schemaFor: (bodyNode: z.ZodType<unknown>) => gridSchemaFor(bodyNode),
  children: (node) =>
    gridReadingOrder(node).map(({ panel, path }) => ({
      node: panel.node,
      path,
    })),
  hasOwnContent: (node) =>
    Boolean(node.title || node.description || node.sections?.length) ||
    node.panels.some(({ title, description }) => title || description),
  metrics: { snapshotHeight: gridSnapshotHeight },
  renderers: {
    react,
    text: (node, { scope }) => text(node, (child) => scope.renderText(child)),
    markdown: (node, { scope }) =>
      markdown(node, (child) => scope.renderMarkdownContent(child)),
    slack: (node, { collector, scope }) =>
      slack(node, (child) => scope.renderSlack(child, collector)),
  },
});
