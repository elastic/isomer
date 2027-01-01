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

import {
  type Composition,
  isVisibleOnSurface,
  type PrimitiveNode,
  type SurfaceName,
} from '@elastic/isomer-sdk';
import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';
import type { Nodes, Table } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { describe, expect, it } from 'vitest';

import { type ChartNode, resolveChart } from './primitives/resolve_chart';
import { expectSlackChartOrTable, readSlack } from './slack_oracle.fixtures';
import {
  examples,
  expectInOrder,
  pack,
  recording,
  runtime,
  sentencesOf,
  squash,
  tableOf,
} from './surface_parity.fixtures';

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
        type: 'composition',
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

const textOf = (node: Nodes): string =>
  'value' in node
    ? node.value
    : 'children' in node
      ? node.children.map(textOf).join('')
      : '';

const rowsOf = (table: Table): string[][] =>
  table.children.map((row) => row.children.map(textOf));
