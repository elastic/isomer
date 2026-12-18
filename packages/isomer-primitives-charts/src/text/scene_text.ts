/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Text and Markdown from the Scene. Every value is the Scene's own string;
// columns the Scene flags as empty are left out of its table.

import { type MarkdownContent, md } from '@elastic/isomer-sdk/markdown';

import type { Scene, SceneColor, SceneTable } from '../scene';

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

/** One xy annotation as the text states it: its `name`, when it happens, and its drawn `color`. */
export interface SceneEventText {
  readonly name?: string;
  readonly when: string;
  /** Whether `when` is a `from to` span. */
  readonly span: boolean;
  readonly color: SceneColor;
}

/** An xy Scene's annotations in draw order; none for another Scene. */
export const sceneEventTexts = (scene: Scene): SceneEventText[] =>
  scene.kind !== 'xy'
    ? []
    : scene.layers.flatMap((layer): SceneEventText[] => {
        if (layer.kind !== 'annotation') {
          return [];
        }
        const { annotation } = layer;
        const { color } = annotation;
        if (annotation.kind === 'point') {
          const name = annotation.label ?? annotation.text;
          return [
            {
              ...(name ? { name } : {}),
              when: annotation.atText,
              span: false,
              color,
            },
          ];
        }
        const when = `${annotation.fromText} to ${annotation.toText}`;
        return [
          {
            ...(annotation.label ? { name: annotation.label } : {}),
            when,
            span: true,
            color,
          },
        ];
      });

/** An annotation as a sentence: `name at when`, or `name from a to b` for a range. */
const eventSentence = ({ name, when, span }: SceneEventText) =>
  !name ? when : `${name} ${span ? 'from' : 'at'} ${when}`;

/**
 * An xy Scene's annotations, then its reference lines, each kind as one
 * sentence listing them in draw order; none for another Scene.
 */
export const sceneEvents = (scene: Scene): string[] => [
  ...listed('Event', 'Events', sceneEventTexts(scene).map(eventSentence)),
  ...sceneReferenceLines(scene),
];

/** The sentence listing an xy Scene's reference lines; none for another Scene. */
export const sceneReferenceLines = (scene: Scene): string[] =>
  scene.kind !== 'xy'
    ? []
    : listed(
        'Reference line',
        'Reference lines',
        scene.layers.flatMap((layer) => {
          if (layer.kind !== 'referenceLine') {
            return [];
          }
          const { label, valueText } = layer.line;
          // A line drawing its value alone carries that value as its label.
          return [
            label && label !== valueText
              ? `${label} at ${valueText}`
              : valueText,
          ];
        })
      );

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
