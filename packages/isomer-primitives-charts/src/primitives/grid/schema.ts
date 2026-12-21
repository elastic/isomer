/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type PrimitiveNode,
  requiredString,
  unresolvedBodyNodeSchema,
  z,
} from '@elastic/isomer-sdk/schema';

type ZodType<T = unknown> = z.ZodType<T>;

import { crossSuperRefine } from '../../schema';

import { settledRows } from './compact';

/** Columns across a grid, as on a Kibana dashboard. */
export const GRID_COLUMNS = 48;

/**
 * Below this width in pixels a grid renders as one column in reading order, as
 * Kibana's dashboard does below EUI's `m` breakpoint.
 */
export const GRID_SINGLE_COLUMN_BELOW = 768;

/** The cross-field rules {@link schema} states in its description, one sentence each. */
export const GRID_RULES = {
  width: `A panel's \`x + w\` is at most ${GRID_COLUMNS}.`,
  ids: 'Panel and section ids are unique within the grid.',
} as const;

const GRID_READING_ORDER =
  'Top-level panels and sections share one `y`: sections follow by `y`, and the top-level panels between two sections form a block of their own, after any section at their `y`. Panels settle within their section or block as on a Kibana dashboard: in reading order, each rises until it meets one before it or the top, and one overlapping a panel before it lands below it. Reading order is each block or section in turn, its panels by settled row, then `x`; ties keep array order.';

const panelShape = <TNode extends ZodType>(node: TNode) => ({
  id: z.string().min(1).optional(),
  title: z
    .string()
    .optional()
    .describe(
      'Shown in the panel header, apart from the node. Absent means no header.'
    ),
  description: z.string().optional(),
  x: z
    .int()
    .min(0)
    .max(GRID_COLUMNS - 1),
  y: z.int().min(0),
  w: z.int().min(1).max(GRID_COLUMNS),
  h: z.int().min(1),
  node,
});

const GRID_DESCRIPTION = [
  `Nodes placed on a ${GRID_COLUMNS}-column grid, with optional sections, as a Kibana dashboard lays out its panels. Positions and sizes are in grid units; a row unit's height is the renderer's. Below ${GRID_SINGLE_COLUMN_BELOW}px wide, and on text surfaces, panels follow reading order in one column.`,
  GRID_READING_ORDER,
  ...Object.values(GRID_RULES),
].join(' ');

interface GridPanelInput {
  id?: string | undefined;
  x: number;
  w: number;
}

interface GridInput {
  panels: GridPanelInput[];
  sections?:
    { id?: string | undefined; panels: GridPanelInput[] }[] | undefined;
}

export const gridCheck = crossSuperRefine<GridInput>(
  ({ panels, sections }, context) => {
    const ids = new Set<string>();
    const claim = (id: string | undefined, path: (string | number)[]) => {
      if (id === undefined) {
        return;
      }
      if (ids.has(id)) {
        context.addIssue({
          code: 'custom',
          path,
          message: `${GRID_RULES.ids} "${id}" repeats.`,
        });
      }
      ids.add(id);
    };
    const checkPanels = (
      list: GridPanelInput[],
      prefix: (string | number)[]
    ) => {
      list.forEach(({ id, x, w }, index) => {
        claim(id, [...prefix, index, 'id']);
        if (x + w > GRID_COLUMNS) {
          context.addIssue({
            code: 'custom',
            path: [...prefix, index, 'w'],
            message: GRID_RULES.width,
          });
        }
      });
    };
    checkPanels(panels, ['panels']);
    (sections ?? []).forEach((section, index) => {
      claim(section.id, ['sections', index, 'id']);
      checkPanels(section.panels, ['sections', index, 'panels']);
    });
  },
  [GRID_RULES.width, GRID_RULES.ids]
);

/** A panel holding a `node`, positioned in grid units. */
export const gridPanelSchema = <TNode extends ZodType>(node: TNode) =>
  z.strictObject(panelShape(node));

export const GRID_PANELS_DESCRIPTION = 'Panels outside any section.';
export const GRID_SECTION_PANELS_DESCRIPTION =
  "Panels with `y` relative to the section's top.";

/** A titled section holding `panels`. */
export const gridSectionSchema = <TPanels extends ZodType>(panels: TPanels) =>
  z.strictObject({
    id: z.string().min(1).optional(),
    title: requiredString(),
    collapsed: z
      .boolean()
      .optional()
      .describe('A collapsed section shows its title alone.'),
    y: z.int().min(0),
    panels,
  });

/** The `grid` object around its panel and section lists, so the primitive can brand them for JSX children. Apply {@link gridCheck} to the result. */
export const gridObjectWith = <
  TPanels extends ZodType<GridInput['panels']>,
  TSections extends ZodType<NonNullable<GridInput['sections']>>,
>(
  panels: TPanels,
  sections: TSections
) =>
  z
    .object({
      type: z.literal('grid'),
      title: z.string().optional(),
      description: z.string().optional(),
      panels,
      sections: sections.optional(),
      slack: z
        .strictObject({
          layout: z
            .enum(['stacked', 'sideBySide'])
            .optional()
            .describe(
              "How Slack places the panels: `stacked`, one under another in reading order, or `sideBySide`, panels whose settled rows overlap in a row as Slack's `layout` block draws them, in reading order, up to three across, which lets Slack draw a panel's chart natively beside its text. Clients that cannot draw a layout show its panels stacked. Absent means `stacked`."
            ),
        })
        .optional()
        .describe('How Slack draws the grid.'),
    })
    .describe(GRID_DESCRIPTION);

const gridObject = <TNode extends ZodType>(node: TNode) => {
  const panel = gridPanelSchema(node);
  return gridObjectWith(
    z.array(panel).describe(GRID_PANELS_DESCRIPTION),
    z.array(
      gridSectionSchema(
        z.array(panel).describe(GRID_SECTION_PANELS_DESCRIPTION)
      )
    )
  ).check(gridCheck);
};

/** The `grid` schema with its panel nodes unresolved, for standalone validation. */
export const schema = gridObject<ZodType<PrimitiveNode>>(
  unresolvedBodyNodeSchema
);

/** The `grid` schema bound to a composition's body-node union. */
export const gridSchemaFor = (bodyNode: ZodType<unknown>) =>
  gridObject(bodyNode);

/** A node placed on the grid, at `x`, `y` with size `w` by `h` in grid units. */
export interface GridPanel<TNode = PrimitiveNode> {
  id?: string;
  title?: string;
  description?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  node: TNode;
}

/** A titled group of panels, positioned by `y` and optionally collapsed. */
export interface GridSection<TNode = PrimitiveNode> {
  id?: string;
  title: string;
  collapsed?: boolean;
  y: number;
  panels: GridPanel<TNode>[];
}

/** A container's node type is hand-written: the body-node union is supplied per composition. */
export interface GridNode<TNode = PrimitiveNode> extends PrimitiveNode {
  type: 'grid';
  title?: string;
  description?: string;
  panels: GridPanel<TNode>[];
  sections?: GridSection<TNode>[];
  slack?: {
    /** Absent means `stacked`. */
    layout?: 'stacked' | 'sideBySide';
  };
}

/** A panel in reading order, with where it sits in the grid. */
export interface GridReadingEntry<TNode = PrimitiveNode> {
  panel: GridPanel<TNode>;
  /** The panel's row once its section or block settles, in place of its `y`. */
  row: number;
  /** The field path of the panel's node, such as `sections[0].panels[2].node`. */
  path: string;
  /** Absent for a top-level panel. */
  section?: GridSection<TNode>;
}

const byPosition = <TNode>(
  panels: readonly { panel: GridPanel<TNode>; index: number }[]
): { panel: GridPanel<TNode>; index: number; row: number }[] => {
  const rows = settledRows(
    panels.map(({ panel }) => panel),
    GRID_COLUMNS
  );
  return panels
    .map((entry, at) => ({ ...entry, row: rows[at]! }))
    .sort(
      (a, b) => a.row - b.row || a.panel.x - b.panel.x || a.index - b.index
    );
};

/** A section, or a run of top-level panels between sections, with its panels in reading order. */
export interface GridBlock<TNode = PrimitiveNode> {
  /** Absent for a run of top-level panels. */
  section?: GridSection<TNode>;
  entries: GridReadingEntry<TNode>[];
}

/** The grid's blocks in reading order ({@link GRID_READING_ORDER}); runs of top-level panels are never empty. */
export const gridBlocks = <TNode>(
  node: Pick<GridNode<TNode>, 'panels' | 'sections'>
): GridBlock<TNode>[] => {
  const sections = (node.sections ?? [])
    .map((section, index) => ({ section, index }))
    .sort((a, b) => a.section.y - b.section.y || a.index - b.index);
  // A panel at a section's `y` follows it: Kibana's sort ties them, and lists sections first.
  const runs = sections.map(
    () => [] as { panel: GridPanel<TNode>; index: number }[]
  );
  const before: { panel: GridPanel<TNode>; index: number }[] = [];
  node.panels.forEach((panel, index) => {
    const after = sections.filter(({ section }) => section.y <= panel.y).length;
    (after === 0 ? before : runs[after - 1]!).push({ panel, index });
  });
  const topLevel = (
    panels: readonly { panel: GridPanel<TNode>; index: number }[]
  ): GridBlock<TNode>[] =>
    panels.length === 0
      ? []
      : [
          {
            entries: byPosition(panels).map(({ panel, index, row }) => ({
              panel,
              row,
              path: `panels[${index}].node`,
            })),
          },
        ];
  return [
    ...topLevel(before),
    ...sections.flatMap(({ section, index: sectionIndex }, at) => [
      {
        section,
        entries: byPosition(
          section.panels.map((panel, index) => ({ panel, index }))
        ).map(({ panel, index, row }) => ({
          panel,
          row,
          section,
          path: `sections[${sectionIndex}].panels[${index}].node`,
        })),
      },
      ...topLevel(runs[at]!),
    ]),
  ];
};

/**
 * Every panel in reading order ({@link GRID_READING_ORDER}), with the path of
 * its node. Panels in a collapsed section are included; a renderer decides
 * whether to draw them.
 */
export const gridReadingOrder = <TNode>(
  node: Pick<GridNode<TNode>, 'panels' | 'sections'>
): GridReadingEntry<TNode>[] =>
  gridBlocks(node).flatMap(({ entries }) => entries);
