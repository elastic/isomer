/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Surface parity: text, Markdown and Slack carry the readings of every Scene
// the pack resolves for every example, nested charts included, as Rendering's
// "Text, Markdown and Slack" states them. Scenes are recorded where the pack
// resolves them, so a new chart primitive or example is covered with no change
// here.

import { isDeepStrictEqual } from 'node:util';

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import {
  type Composition,
  isVisibleOnSurface,
  primitiveExamples,
  type PrimitiveNode,
  type SurfaceName,
} from '@elastic/isomer-sdk';
import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';
import type { Nodes, Table } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { describe, expect, it } from 'vitest';

import { createChartsPack } from './pack';
import { type ChartNode, resolveChart } from './primitives/resolve_chart';
import type { SceneAxis } from './primitives/xy_chart/scene';
import type { XyChartNode } from './primitives/xy_chart/schema';
import type { ResolveChartOptions } from './resolve/common';
import type { Scene } from './scene/types';
import { categoryLabels } from './text/slack_axis_labels';
import { type SlackChartOptions, slackXyValues } from './text/slack_chart';

const resolved: { node: ChartNode; scene: Scene }[] = [];
const pack = createChartsPack({
  resolveScene: (node: ChartNode, options: ResolveChartOptions) => {
    const scene = resolveChart(node, options);
    resolved.push({ node, scene });
    return scene;
  },
});
const runtime = createIsomerRuntime({ packs: [pack] });

const view = (node: PrimitiveNode): Composition => ({
  type: 'view',
  body: [node],
});

const examples = pack.primitives.flatMap((definition) =>
  primitiveExamples(definition).map(({ name, node }) => ({
    type: definition.type,
    name: name ?? '(unnamed)',
    composition: view(node),
  }))
);

/** What `render` returns, and every Scene the pack resolved while it ran. */
const recording = <T>(render: () => T) => {
  resolved.length = 0;
  const output = render();
  return { output, scenes: resolved.splice(0) };
};

// The readings every text surface carries, from Rendering's contract.

const notesOf = ({ interactions }: Scene) =>
  interactions.emphasis.flatMap(({ note }) => (note ? [note] : []));

/** An xy Scene's annotations, then its reference lines, in draw order: each one's name before its times or value. */
const eventsOf = (scene: Scene, grouped = false): string[] => {
  if (scene.kind !== 'xy') {
    return [];
  }
  const annotations = scene.layers.flatMap((layer) => {
    if (layer.kind !== 'annotation') {
      return [];
    }
    const { annotation } = layer;
    return annotation.kind === 'point'
      ? [annotation.label ?? annotation.text ?? '', annotation.atText]
      : [annotation.label ?? '', annotation.fromText, annotation.toText];
  });
  // Slack groups points of one name on one line: the name, then each time.
  const byName = new Map<string, string[]>();
  for (const layer of scene.layers) {
    if (layer.kind !== 'annotation') {
      continue;
    }
    const { annotation } = layer;
    const point = annotation.kind === 'point';
    const name = point
      ? (annotation.label ?? annotation.text ?? '')
      : (annotation.label ?? '');
    const key = `${annotation.kind}|${name}`;
    byName.set(key, [
      ...(byName.get(key) ?? [name]),
      ...(point
        ? [annotation.atText]
        : [annotation.fromText, annotation.toText]),
    ]);
  }
  const groupedAnnotations = [...byName.values()].flat();
  // A line whose drawn text is its value states that value once.
  const lines = scene.layers.flatMap((layer) => {
    if (layer.kind !== 'referenceLine') {
      return [];
    }
    const { label = '', valueText } = layer.line;
    return [label === valueText ? '' : label, valueText];
  });
  return [...(grouped ? groupedAnnotations : annotations), ...lines].filter(
    Boolean
  );
};

/** The summary, description, notes, then annotations and reference lines, in order. */
const sentencesOf = (scene: Scene, grouped = false): string[] => [
  scene.summary,
  ...(scene.description ? [scene.description] : []),
  ...notesOf(scene),
  ...eventsOf(scene, grouped),
];

/** The table as rows of strings: header, rows in `order`, footer; empty columns left out. */
const tableOf = (
  { table }: Scene,
  order: readonly number[] = table.rows.map((_, index) => index),
  { rows: maxRows = Infinity, columns: maxColumns = Infinity } = {}
): string[][] | undefined => {
  const shown = table.columns
    .flatMap((column, index) => (column.empty ? [] : [index]))
    .slice(0, maxColumns);
  if (table.rows.length === 0 || shown.length === 0) {
    return undefined;
  }
  const pick = (cells: readonly string[]) =>
    shown.map((index) => cells[index] ?? '');
  const footer = table.footer ? [pick(table.footer)] : [];
  return [
    pick(table.columns.map(({ label }) => label)),
    ...order
      .slice(0, maxRows - 1 - footer.length)
      .map((position) => pick(table.rows[position]!.cells)),
    ...footer,
  ];
};

/** Whether `needles` occur in `haystack` in order. Reports the first that does not. */
const expectInOrder = (haystack: string, needles: readonly string[]) => {
  let from = 0;
  for (const needle of needles) {
    const at = haystack.indexOf(needle, from);
    expect(at, `"${needle}" in order in:\n${haystack}`).toBeGreaterThanOrEqual(
      0
    );
    from = at + needle.length;
  }
};

// Slack may split a long paragraph where it has whitespace.
const squash = (text: string) => text.replace(/\s+/g, '');

// The primitives the pack resolves a Scene for, read from the resolver rather
// than from any surface.
const chartTypes = new Set(
  examples
    .flatMap(({ composition }) => composition.body)
    .filter(
      (node) =>
        resolveChart(node as ChartNode, { scheme: 'light' }) !== undefined
    )
    .map(({ type }) => type)
);

/** `value` as JSON with its keys sorted, so key order does not tell nodes apart. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, entry: unknown) =>
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))
        )
      : entry
  );

/**
 * Every chart node in `value`, nested in a grid or not, as {@link canonical}
 * JSON. Given a `surface`, only those it shows: not in a collapsed section,
 * which shows its title alone, nor under a `surfaces` hint that leaves it out.
 */
const chartNodesOf = (value: unknown, surface?: SurfaceName): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => chartNodesOf(entry, surface));
  }
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const { type, collapsed, panels } = value as {
    type?: unknown;
    collapsed?: unknown;
    panels?: unknown;
  };
  if (surface !== undefined) {
    if (collapsed === true && Array.isArray(panels)) {
      return [];
    }
    if (typeof type === 'string' && !isVisibleOnSurface(value, surface)) {
      return [];
    }
  }
  if (typeof type === 'string' && chartTypes.has(type)) {
    return [canonical(value)];
  }
  return Object.values(value).flatMap((entry) => chartNodesOf(entry, surface));
};

/** A surface's render of a composition: the Scenes it resolved, and the nodes it sent as pictures. */
interface Reach {
  readonly surface: SurfaceName;
  readonly render: (composition: Composition) => {
    scenes: readonly { node: ChartNode }[];
    pictured?: readonly unknown[];
  };
}

/** How many times each string occurs in `values`. */
const tally = (values: readonly string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
};

/** The chart nodes `reach` resolved or pictured, as {@link canonical} JSON. */
const reachedBy = (reach: Reach, composition: Composition) => {
  const { scenes, pictured = [] } = reach.render(composition);
  const resolved = scenes.map(({ node }) => canonical(node));
  const unmatched = [...resolved];
  // A chart whose `slack` renderer resolves its Scene and then steps down to its picture is reached once.
  const pictures = chartNodesOf(pictured).filter((node) => {
    const index = unmatched.indexOf(node);
    if (index === -1) {
      return true;
    }
    unmatched.splice(index, 1);
    return false;
  });
  return [...resolved, ...pictures];
};

/**
 * How many times `reach` resolves or pictures one chart of each type, drawn
 * alone: a surface may resolve a chart more than once, as Slack does.
 */
const perChart = (reach: Reach): Map<string, number> =>
  new Map(
    [...chartTypes].map((type) => {
      const { composition } = examples.find(
        (example) => example.type === type
      )!;
      return [type, reachedBy(reach, composition).length];
    })
  );

/**
 * Each chart node of `composition`, as parsed, is resolved or pictured as
 * many times per occurrence as the surface does a lone chart of its type, so
 * a chart a surface drops, even one repeated elsewhere, cannot shrink the
 * oracle below.
 */
const expectReached = (
  reach: Reach,
  composition: Composition,
  counts: Map<string, number>
) => {
  const { composition: parsed } = runtime.parse(composition);
  const charts = chartNodesOf(parsed, reach.surface);
  const expected = new Map(
    [...tally(charts)].map(([node, occurrences]) => {
      const { type } = JSON.parse(node) as { type: string };
      return [node, occurrences * counts.get(type)!];
    })
  );
  expect(tally(reachedBy(reach, composition))).toEqual(expected);
};

const reachText: Reach = {
  surface: 'text',
  render: (composition) =>
    recording(() => runtime.surfaces.text.render(composition)),
};
const reachMarkdown: Reach = {
  surface: 'markdown',
  render: (composition) =>
    recording(() => runtime.surfaces.markdown.render(composition)),
};
const reachSlack: Reach = {
  surface: 'slack',
  render: (composition) =>
    recording(() =>
      runtime.surfaces.slack.render(composition, { heading: false })
    ),
};
const reachSlackPictures: Reach = {
  surface: 'slack',
  render: (composition) => {
    const { output, scenes } = recording(() =>
      runtime.surfaces.slack.render(composition, {
        heading: false,
        collectAssets: true,
      })
    );
    return { scenes, pictured: output.assets.map(({ node }) => node) };
  },
};

const chartCases = examples.map((example) => ({
  ...example,
  charts: chartNodesOf(example.composition).length,
}));

describe('surface parity', () => {
  it('finds a chart in every chart example, nested or not', () => {
    expect([...chartTypes].sort()).toEqual(
      expect.arrayContaining(['dataTable', 'metric', 'xyChart'])
    );
    for (const { type, charts } of chartCases) {
      if (chartTypes.has(type)) {
        expect(charts).toBe(1);
      }
    }
    expect(chartCases.some(({ type }) => type === 'grid')).toBe(true);
    expect(
      chartCases
        .filter(({ type }) => type === 'grid')
        .every(({ charts }) => charts > 0)
    ).toBe(true);
  });

  const cases = chartCases.filter(({ charts }) => charts > 0);

  it.each([
    ['text', reachText],
    ['Markdown', reachMarkdown],
    ['Slack without pictures', reachSlack],
    ['Slack with pictures', reachSlackPictures],
  ] as const)(
    '%s reaches every chart of every example, once per time it occurs',
    (_, reach) => {
      const counts = perChart(reach);
      for (const count of counts.values()) {
        expect(count).toBeGreaterThan(0);
      }
      for (const { composition } of cases) {
        expectReached(reach, composition, counts);
      }
    }
  );

  it.each([
    ['text', reachText],
    ['Markdown', reachMarkdown],
    ['Slack without pictures', reachSlack],
    ['Slack with pictures', reachSlackPictures],
  ] as const)(
    '%s expects no chart in a collapsed section, or hidden from it',
    (_, reach) => {
      const metric = examples.find(({ type }) => type === 'metric')!.composition
        .body[0] as PrimitiveNode;
      const shown = { ...metric, title: 'Shown' };
      const composition: Composition = {
        type: 'view',
        body: [
          {
            type: 'grid',
            panels: [{ x: 0, y: 0, w: 24, h: 8, node: shown }],
            sections: [
              {
                title: 'Archive',
                collapsed: true,
                y: 8,
                panels: [
                  {
                    x: 0,
                    y: 0,
                    w: 24,
                    h: 8,
                    node: { ...metric, title: 'Collapsed' },
                  },
                ],
              },
            ],
          } as PrimitiveNode,
          {
            ...metric,
            title: 'Hidden',
            surfaces: ['react', 'snapshot'],
          } as PrimitiveNode,
        ],
      };
      const { composition: parsed, errors } = runtime.parse(composition);
      expect(errors).toEqual([]);
      expect(chartNodesOf(parsed, reach.surface)).toEqual([
        canonical(
          (parsed!.body[0] as unknown as { panels: { node: unknown }[] })
            .panels[0]!.node
        ),
      ]);
      expectReached(reach, composition, perChart(reach));
    }
  );

  it.each(cases)(
    'text: $type: $name writes each Scene’s sentences, table and link',
    ({ composition }) => {
      const { output, scenes } = recording(() =>
        runtime.surfaces.text.render(composition)
      );
      for (const { scene } of scenes) {
        expectInOrder(output, sentencesOf(scene));
        const table = tableOf(scene);
        if (table) {
          expect(output).toContain(
            table.map((row) => row.join(' | ')).join('\n')
          );
        }
        const { link } = scene.interactions;
        if (link) {
          expect(output).toContain(`${link.label}: ${link.href}`);
        }
      }
    }
  );

  it.each(cases)(
    'Markdown: $type: $name reads back as each Scene’s sentences, GFM table and link',
    ({ composition }) => {
      const { output, scenes } = recording(() =>
        runtime.surfaces.markdown.render(composition)
      );
      const tree = fromMarkdown(output, {
        extensions: [gfm()],
        mdastExtensions: [gfmFromMarkdown()],
      });
      const paragraphs: string[] = [];
      const tables: string[][][] = [];
      const links: { href: string; label: string }[] = [];
      const visit = (node: Nodes) => {
        if (node.type === 'paragraph') {
          paragraphs.push(textOf(node));
        }
        if (node.type === 'table') {
          tables.push(rowsOf(node));
        }
        if (node.type === 'link') {
          links.push({ href: node.url, label: textOf(node) });
        }
        if ('children' in node) {
          node.children.forEach(visit);
        }
      };
      visit(tree);
      for (const { scene } of scenes) {
        expectInOrder(paragraphs.join('\n'), sentencesOf(scene));
        const table = tableOf(scene);
        if (table) {
          expect(tables).toContainEqual(table);
        }
        const { link } = scene.interactions;
        if (link) {
          expect(links).toContainEqual(link);
        }
      }
    }
  );

  it.each(cases)(
    'Slack without pictures: $type: $name carries each Scene’s sentences, table and link',
    ({ composition }) => {
      const { output, scenes } = recording(() =>
        runtime.surfaces.slack.render(composition, { heading: false })
      );
      expect(output.assets).toEqual([]);
      const read = readSlack(output.blocks);
      for (const recorded of scenes) {
        const { scene } = recorded;
        expectInOrder(squash(read.text), sentencesOf(scene, true).map(squash));
        expectSlackChartOrTable(read, recorded);
        const { link } = scene.interactions;
        if (link) {
          expect(read.links).toContainEqual(link);
        }
      }
      expect(read.charts).toEqual([]);
    }
  );

  it.each(cases)(
    'Slack with pictures: $type: $name draws each chart Slack can, sends each other picture with its text as alt text, and the rest as text',
    ({ composition }) => {
      const { output, scenes } = recording(() =>
        runtime.surfaces.slack.render(composition, {
          heading: false,
          collectAssets: true,
        })
      );
      // Each upload is an image posted, or one only a layout's `fallback`
      // shows, as a native chart's picture is; only a posted one stands for
      // its node.
      const altByRef = new Map<string, string>();
      const postedRefs = new Set<string>();
      const readImages =
        (inFallback: boolean) => (key: string, value: unknown) => {
          if (key === 'fallback' && !inFallback) {
            return undefined;
          }
          const image = value as {
            type?: unknown;
            alt_text?: unknown;
            slack_file?: { ref?: unknown };
          } | null;
          if (
            image?.type === 'image' &&
            typeof image.alt_text === 'string' &&
            typeof image.slack_file?.ref === 'string'
          ) {
            altByRef.set(image.slack_file.ref, image.alt_text);
            if (!inFallback) {
              postedRefs.add(image.slack_file.ref);
            }
          }
          return value;
        };
      JSON.stringify(output.blocks, readImages(false));
      JSON.stringify(output.blocks, readImages(true));
      expect(altByRef.size).toBe(output.assets.length);
      const pictured = output.assets
        .filter(({ ref }) => postedRefs.has(ref))
        .map(({ node }) => JSON.stringify(node));
      const alts = output.assets.map(({ ref }) => altByRef.get(ref));
      output.assets.forEach(({ node }, index) => {
        expect(pack.slackAssetTypes).toContain(node.type);
        const text = runtime.surfaces.text.renderNode(node);
        const alt = alts[index]!;
        if (text.length <= SLACK_LIMITS.imageAltTextChars) {
          expect(alt).toBe(text);
        } else {
          expect(alt.length).toBeLessThanOrEqual(
            SLACK_LIMITS.imageAltTextChars
          );
          expect(text.startsWith(alt.slice(0, -1).trimEnd())).toBe(true);
        }
      });
      const read = readSlack(output.blocks);
      for (const { node, scene } of scenes) {
        const index = pictured.indexOf(JSON.stringify(node));
        if (index !== -1) {
          pictured.splice(index, 1);
          continue;
        }
        expectInOrder(squash(read.text), sentencesOf(scene, true).map(squash));
        expectSlackChartOrTable(read, { node, scene });
      }
      expect(read.charts).toEqual([]);
    }
  );
});

/** A chart Slack draws, read back as its title, categories and each series' or segment's values. */
const chartReading = (chart: {
  type: string;
  segments?: { label: string; value: number }[];
  series?: { name: string; data: { label: string; value: number }[] }[];
  axis_config?: { categories: string[] };
}) =>
  chart.type === 'pie'
    ? { segments: chart.segments }
    : {
        categories: chart.axis_config?.categories,
        series: chart.series?.map(({ name, data }) => ({
          name,
          values: chart.axis_config?.categories.map(
            (category) => data.find(({ label }) => label === category)?.value
          ),
        })),
      };

/** A fractional percent's 0.12, as Slack draws it: 12. */
const asDrawn = (axis: SceneAxis | undefined, y: number) =>
  axis?.format.kind === 'percent' && axis.format.fractional !== false
    ? Number((y * 100).toPrecision(15))
    : y;

/**
 * The categories a `slack.thin` chart keeps: every nth, n from the fewest past
 * Slack's points up while every nth can keep half of every nth at the fewest
 * n, ending as late as it can, the first such that keeps each
 * series' lowest and highest value, unless it keeps under half of every nth at
 * the fewest n ending on the last; then, n from the fewest up, every nth with
 * the first, the last or both added, ending as late as it can, the first of
 * those that holds them within Slack's points. Failing both, that wider step;
 * failing all, none.
 */
const thinnedIndices = (
  values: readonly (readonly { y: number | null }[])[],
  length: number,
  thin: boolean
): number[] | undefined => {
  const limit = SLACK_LIMITS.dataVisualizationPoints;
  const all = Array.from({ length }, (_, index) => index);
  if (!thin || length <= limit) {
    return all;
  }
  const holds = (kept: readonly number[]) =>
    values.every((series) => {
      const ys = series.flatMap(({ y }) =>
        typeof y === 'number' && Number.isFinite(y) ? [y] : []
      );
      const shownYs = kept.map((index) => series[index]!.y);
      return (
        ys.length === 0 ||
        (shownYs.includes(Math.min(...ys)) && shownYs.includes(Math.max(...ys)))
      );
    });
  const everyNth = (step: number, offset: number) =>
    all.filter((index) => (length - 1 - index) % step === offset);
  const range = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, index) => from + index);
  const fewest = Math.ceil(length / limit);
  const most = everyNth(fewest, 0).length;
  const steps = range(fewest, length).filter(
    (step) => Math.ceil(length / step) * 2 >= most
  );
  const even = steps
    .flatMap((step) => range(0, step).map((offset) => everyNth(step, offset)))
    .find(holds);
  if (even && even.length * 2 >= most) {
    return even;
  }
  const withEnds = steps
    .flatMap((step) =>
      [[0], [length - 1], [0, length - 1]].flatMap((ends) =>
        range(0, step).flatMap((offset) => {
          const base = everyNth(step, offset);
          return ends.some((index) => base.includes(index))
            ? []
            : [[...base, ...ends]];
        })
      )
    )
    .find((kept) => kept.length <= limit && holds(kept));
  return withEnds ?? even;
};

/**
 * What a Scene shows, read as {@link chartReading} reads a chart: an xy Scene's series its legend shows, each missing value filled as Kibana draws it.
 * With `slack.thin`, a continuous axis past Slack's points keeps the categories {@link thinnedIndices} names, and shows none when it names none; a time axis's labels are shortened as `slack_chart.test.ts` checks.
 */
const sceneReading = (scene: Scene, slack: SlackChartOptions = {}) => {
  if (scene.kind === 'partition') {
    return {
      segments: scene.nodes.map(({ label, value }) => ({ label, value })),
    };
  }
  if (scene.kind !== 'xy') {
    return undefined;
  }
  const shown = new Set(
    scene.legend.items.flatMap(({ key, hidden }) => (hidden ? [] : [key]))
  );
  const series = scene.layers.flatMap((layer) =>
    layer.kind === 'series' && shown.has(layer.series.key) ? [layer.series] : []
  );
  const { categories, values } = slackXyValues(scene, series);
  const indices = thinnedIndices(
    values,
    categories.length,
    slack.thin === true && scene.axes.x.scale !== 'ordinal'
  );
  if (indices === undefined) {
    return undefined;
  }
  const kept = (_: unknown, index: number) => indices.includes(index);
  return {
    categories: categoryLabels({
      ...scene,
      categories: categories.filter(kept),
    }).labels,
    series: series.map(({ label, axis }, index) => ({
      name: label,
      values: values[index]!.filter(kept).map(({ y }) =>
        y === null ? undefined : asDrawn(scene.axes[axis], y)
      ),
    })),
  };
};

/**
 * A chart Slack draws itself shows the Scene's categories, series and values, or its slices, under its title, each label it shortens ({@link readsAs}) in full in its text, and stands for this Scene alone: a matched chart leaves `read.charts`.
 * Any other Scene carries its table, as {@link expectSlackTable} states.
 */
const expectSlackChartOrTable = (
  read: ReturnType<typeof readSlack>,
  { node, scene }: { node: ChartNode; scene: Scene }
) => {
  const reading = sceneReading(scene, 'slack' in node ? node.slack : {});
  const index = read.charts.findIndex(
    ({ title, chart }) =>
      title === scene.title && readsAs(chartReading(chart), reading)
  );
  if (index === -1) {
    expectSlackTable(read, scene);
    return;
  }
  const shortened: string[] = [];
  readsAs(chartReading(read.charts[index]!.chart), reading, shortened);
  for (const label of shortened) {
    expect(read.text).toContain(label);
  }
  read.charts.splice(index, 1);
};

/**
 * Whether a chart's `drawn` reading shows the Scene's `full` one: equal, but
 * for a label past Slack's 20 characters drawn as its start and end either
 * side of one ellipsis, within them. Each label so drawn joins `shortened`.
 */
const readsAs = (
  drawn: unknown,
  full: unknown,
  shortened: string[] = []
): boolean => {
  if (typeof drawn === 'string' && typeof full === 'string') {
    if (drawn === full) {
      return true;
    }
    const abbreviates =
      full.length > SLACK_LIMITS.dataVisualizationLabelChars &&
      drawn.length <= SLACK_LIMITS.dataVisualizationLabelChars &&
      [...drawn].some(
        (char, at) =>
          char === '…' &&
          full.startsWith(drawn.slice(0, at)) &&
          full.endsWith(drawn.slice(at + 1))
      );
    if (abbreviates) {
      shortened.push(full);
    }
    return abbreviates;
  }
  if (Array.isArray(drawn) && Array.isArray(full)) {
    return (
      drawn.length === full.length &&
      drawn.every((entry, at) => readsAs(entry, full[at], shortened))
    );
  }
  if (
    typeof drawn === 'object' &&
    drawn !== null &&
    typeof full === 'object' &&
    full !== null &&
    !Array.isArray(drawn) &&
    !Array.isArray(full)
  ) {
    const keys = Object.keys(drawn);
    return (
      isDeepStrictEqual(keys.sort(), Object.keys(full).sort()) &&
      keys.every((key) =>
        readsAs(
          (drawn as Record<string, unknown>)[key],
          (full as Record<string, unknown>)[key],
          shortened
        )
      )
    );
  }
  return isDeepStrictEqual(drawn, full);
};

describe('the Slack chart oracle', () => {
  const readingOf = (values: readonly number[]) => {
    const node: XyChartNode = {
      type: 'xyChart',
      title: 'Requests',
      data: {
        columns: [
          { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
          {
            id: 'v',
            label: 'Requests',
            type: 'number',
            role: 'metric',
            format: { kind: 'percent' },
          },
        ],
        rows: values.map((value, index) => [index * 3_600_000, value]),
      },
      layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'v' }] }],
    };
    const {
      scenes: [recorded],
    } = recording(() => runtime.surfaces.text.render(view(node)));
    return sceneReading(recorded!.scene)!;
  };
  const matches = (
    reading: ReturnType<typeof readingOf>,
    values: readonly number[]
  ) =>
    isDeepStrictEqual(
      {
        categories: reading.categories,
        series: [{ name: 'Requests', values: [...values] }],
      },
      reading
    );

  const thinned = (...peaks: number[]): XyChartNode => ({
    type: 'xyChart',
    title: 'Requests',
    data: {
      columns: [
        { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
        ...peaks.map((_, index) => ({
          id: `v${index}`,
          label: `Requests ${index}`,
          type: 'number' as const,
          role: 'metric' as const,
        })),
      ],
      rows: Array.from({ length: 30 }, (_, row) => [
        row * 60_000,
        ...peaks.map((peak) => (row === peak ? 12 : 1)),
      ]),
    },
    layers: [
      {
        kind: 'data',
        mark: 'line',
        x: 'x',
        y: peaks.map((_, index) => ({ column: `v${index}` })),
      },
    ],
    slack: { thin: true },
  });
  const renderedSlack = (node: XyChartNode) => {
    const {
      output,
      scenes: [recorded],
    } = recording(() =>
      runtime.surfaces.slack.render(view(node), { heading: false })
    );
    return { read: readSlack(output.blocks), recorded: recorded! };
  };

  it('matches a thinned chart on a long date format as Slack draws it', () => {
    const { read, recorded } = renderedSlack(thinned(2));
    expect(read.charts).toHaveLength(1);
    const { data } = read.charts[0]!.chart.series![0]!;
    expect(data.map(({ value }) => value)).toEqual([
      1, 12, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    ]);
    expectSlackChartOrTable(read, recorded);
    expect(read.charts).toEqual([]);
  });

  it('reads no chart where no thinning keeps every peak', () => {
    const { read, recorded } = renderedSlack(thinned(2, 3));
    expect(sceneReading(recorded.scene, { thin: true })).toBeUndefined();
    expect(read.charts).toEqual([]);
  });

  it('reads a fractional percent as Slack draws it', () => {
    const reading = readingOf([0.42, 0.51]);
    expect(matches(reading, [42, 51])).toBe(true);
    expect(matches(reading, [0.42, 0.51])).toBe(false);
  });
});

const SLACK_TABLE = {
  rows: SLACK_LIMITS.tableRows,
  columns: SLACK_LIMITS.tableColumns,
};

const SLACK_DATA_TABLE = {
  rows: SLACK_LIMITS.dataTableRows,
  columns: SLACK_LIMITS.dataTableColumns,
};

const filled = (table: string[][]) =>
  table.map((row) => row.map((cell) => cell || '—'));

/**
 * A table Scene is a native `data_table` in its starting order, cut to Slack's caps, or a `table` when it has a footer.
 * Any other Scene's table, in `data` order, is native when it fits those caps and rich text holding every cell as `heading: cell` when it does not.
 */
const expectSlackTable = (
  { text, tables, dataTables }: ReturnType<typeof readSlack>,
  scene: Scene
) => {
  if (scene.kind === 'table' && !scene.table.footer) {
    const table = tableOf(scene, scene.order, SLACK_DATA_TABLE);
    if (table) {
      expect(dataTables).toContainEqual(filled(table));
    }
    return;
  }
  const table =
    scene.kind === 'table'
      ? tableOf(scene, scene.order, SLACK_TABLE)
      : tableOf(scene);
  if (!table) {
    return;
  }
  const fits =
    table.length <= SLACK_TABLE.rows &&
    table.every((row) => row.length <= SLACK_TABLE.columns);
  if (fits) {
    expect(tables).toContainEqual(filled(table));
  } else {
    const [header = [], ...body] = table;
    expectInOrder(
      squash(text),
      body.flatMap((row) =>
        row.map((cell, column) => {
          const heading = header[column] ?? '';
          return squash(heading.trim() ? `${heading}: ${cell}` : cell);
        })
      )
    );
  }
};

const textOf = (node: Nodes): string =>
  'value' in node
    ? node.value
    : 'children' in node
      ? node.children.map(textOf).join('')
      : '';

const rowsOf = (table: Table): string[][] =>
  table.children.map((row) => row.children.map(textOf));

/** mrkdwn as Slack shows it: links as their label, then entities decoded. */
const readMrkdwn = (
  mrkdwn: string,
  links: { href: string; label: string }[]
): string =>
  mrkdwn
    .replace(/<([^|>]+)\|([^>]*)>/g, (_, href: string, label: string) => {
      links.push({ href, label: decode(label) });
      return label;
    })
    .split(/(&lt;|&gt;|&amp;)/)
    .map(decode)
    .join('');

const decode = (text: string) =>
  text.replace(/&lt;|&gt;|&amp;/g, (entity) =>
    entity === '&lt;' ? '<' : entity === '&gt;' ? '>' : '&'
  );

/** Every string Slack shows, in block order; each native table and data table as rows of strings; each link. */
const readSlack = (blocks: readonly unknown[]) => {
  const texts: string[] = [];
  const tables: string[][][] = [];
  const dataTables: string[][][] = [];
  const links: { href: string; label: string }[] = [];
  const charts: {
    title: string;
    chart: Parameters<typeof chartReading>[0];
  }[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    const block = value as Record<string, unknown>;
    if (block.type === 'data_visualization') {
      charts.push(block as (typeof charts)[number]);
      return;
    }
    if (block.type === 'table') {
      tables.push(
        (block.rows as { text: string }[][]).map((row) =>
          row.map(({ text }) => text)
        )
      );
      return;
    }
    if (block.type === 'data_table') {
      dataTables.push(
        (block.rows as { text?: string; value?: number }[][]).map((row) =>
          row.map(({ text, value }) => text ?? String(value))
        )
      );
      return;
    }
    if (block.type === 'mrkdwn' && typeof block.text === 'string') {
      texts.push(readMrkdwn(block.text, links));
      return;
    }
    if (block.type === 'link' && typeof block.url === 'string') {
      const label = typeof block.text === 'string' ? block.text : block.url;
      links.push({ href: block.url, label });
      texts.push(label);
      return;
    }
    if (typeof block.text === 'string') {
      texts.push(block.text);
    }
    // A layout's `fallback` is for clients that cannot draw it, so what is posted is read without it.
    Object.entries(block).forEach(
      ([key, entry]) => key !== 'fallback' && visit(entry)
    );
  };
  visit(blocks);
  return { text: texts.join('\n'), tables, dataTables, links, charts };
};
