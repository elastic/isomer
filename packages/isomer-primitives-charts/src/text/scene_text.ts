/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Text and Markdown from the Scene. Every value is the Scene's own string;
// columns the Scene flags as empty are left out of its table.

import { type MarkdownContent, md } from '@elastic/isomer-sdk/markdown';

import type { Scene, SceneTable } from '../scene';

/** The authored description, when the node has one. */
export const described = ({ description }: Scene): string[] =>
  description ? [description] : [];

/** The Scene's emphasis notes, in order. */
export const sceneNotes = ({ interactions }: Scene): string[] =>
  interactions.emphasis.flatMap(({ note }) => (note ? [note] : []));

const listed = (one: string, many: string, items: readonly string[]) =>
  items.length === 0
    ? []
    : [`${items.length === 1 ? one : many}: ${items.join('; ')}.`];

/**
 * An xy Scene's annotations, then its reference lines, each kind as one
 * sentence listing them in draw order; none for another Scene.
 */
export const sceneEvents = (scene: Scene): string[] => {
  if (scene.kind !== 'xy') {
    return [];
  }
  const events: string[] = [];
  const lines: string[] = [];
  for (const layer of scene.layers) {
    if (layer.kind === 'annotation') {
      const { annotation } = layer;
      if (annotation.kind === 'point') {
        const name = annotation.label ?? annotation.text;
        events.push(
          name ? `${name} at ${annotation.atText}` : annotation.atText
        );
      } else {
        const span = `${annotation.fromText} to ${annotation.toText}`;
        events.push(
          annotation.label ? `${annotation.label} from ${span}` : span
        );
      }
    } else if (layer.kind === 'referenceLine') {
      const { label, valueText } = layer.line;
      // A line drawing its value alone carries that value as its label.
      lines.push(
        label && label !== valueText ? `${label} at ${valueText}` : valueText
      );
    }
  }
  return [
    ...listed('Event', 'Events', events),
    ...listed('Reference line', 'Reference lines', lines),
  ];
};

const shownColumns = (table: SceneTable) =>
  table.columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => !column.empty);

// The Scene's table: a header row, one row per data row in `data` order, then
// the footer; or nothing when there is no row or no shown column.
const tableOf = ({ table }: Scene): string[][] | undefined => {
  const columns = shownColumns(table);
  if (table.rows.length === 0 || columns.length === 0) {
    return undefined;
  }
  const { footer } = table;
  return [
    columns.map(({ column }) => column.label),
    ...table.rows.map(({ cells }) =>
      columns.map(({ index }) => cells[index] ?? '')
    ),
    ...(footer ? [columns.map(({ index }) => footer[index] ?? '')] : []),
  ];
};

/**
 * The summary, description, each emphasis note and the {@link sceneEvents} on
 * their own lines, then the table and its footer with cells separated by
 * ` | `, then the link, each as its own paragraph.
 */
export const sceneToText = (scene: Scene): string => {
  const { link } = scene.interactions;
  const table = tableOf(scene);
  return [
    [
      scene.summary,
      ...described(scene),
      ...sceneNotes(scene),
      ...sceneEvents(scene),
    ].join('\n'),
    ...(table ? [table.map((row) => row.join(' | ')).join('\n')] : []),
    ...(link ? [`${link.label}: ${link.href}`] : []),
  ].join('\n\n');
};

/** {@link sceneToMarkdown} in its parts: the summary, the description and notes, the {@link sceneEvents}, the table and the link. */
export const sceneMarkdownParts = (
  scene: Scene
): Record<
  'summary' | 'sentences' | 'events' | 'table' | 'link',
  MarkdownContent
> => {
  const { link } = scene.interactions;
  const [header, ...rows] = tableOf(scene) ?? [];
  return {
    summary: md.paragraph(scene.summary),
    sentences: [
      ...described(scene).map((description) => md.paragraph(description)),
      ...sceneNotes(scene).map((note) => md.paragraph(md.emphasis(note))),
    ],
    events: sceneEvents(scene).map((sentence) => md.paragraph(sentence)),
    table: header ? [md.table(header, rows)] : [],
    link: link ? [md.paragraph(md.link(link.label, link.href))] : [],
  };
};

/** The sentences, the table and its footer as a GFM table, and the link. */
export const sceneToMarkdown = (scene: Scene): MarkdownContent => {
  const { summary, sentences, events, table, link } = sceneMarkdownParts(scene);
  return [summary, sentences, events, table, link];
};
