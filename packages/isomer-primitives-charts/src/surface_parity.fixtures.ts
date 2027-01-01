/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import {
  type Composition,
  primitiveExamples,
  type PrimitiveNode,
} from '@elastic/isomer-sdk';
import { expect } from 'vitest';

import { createChartsPack } from './pack';
import { type ChartNode, resolveChart } from './primitives/resolve_chart';
import type { ResolveChartOptions } from './resolve/common';
import type { Scene } from './scene/types';

const resolved: { node: ChartNode; scene: Scene }[] = [];
export const pack = createChartsPack({
  resolveScene: (node: ChartNode, options: ResolveChartOptions) => {
    const scene = resolveChart(node, options);
    resolved.push({ node, scene });
    return scene;
  },
});
export const runtime = createIsomerRuntime({ packs: [pack] });

export const view = (node: PrimitiveNode): Composition => ({
  type: 'composition',
  body: [node],
});

export const examples = pack.primitives.flatMap((definition) =>
  primitiveExamples(definition).map(({ name, node }) => ({
    type: definition.type,
    name: name ?? '(unnamed)',
    composition: view(node),
  }))
);

/** What `render` returns, and every Scene the pack resolved while it ran. */
export const recording = <T>(render: () => T) => {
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
  // Slack lists each annotation name once: the name, then each of its times.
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
    byName.set(name, [
      ...(byName.get(name) ?? [name]),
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
export const sentencesOf = (scene: Scene, grouped = false): string[] => [
  scene.summary,
  ...(scene.description ? [scene.description] : []),
  ...notesOf(scene),
  ...eventsOf(scene, grouped),
];

/** The table as rows of strings: header, rows in `order`, footer; empty columns left out. */
export const tableOf = (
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
export const expectInOrder = (haystack: string, needles: readonly string[]) => {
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
export const squash = (text: string) => text.replace(/\s+/g, '');
