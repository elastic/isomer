/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Point annotations in one x bucket draw as one line, as Kibana's
// `getAnnotationsGroupedByInterval` (`expression_xy/public/components/annotations.tsx`) groups them.

import {
  formatAxisValue,
  type SceneAnnotation,
  type XyScene,
} from '@elastic/isomer-primitives-charts/scene';

import { bucketWidthOf, numericXs, seriesOf } from './events';

type PointAnnotation = Extract<SceneAnnotation, { kind: 'point' }>;

/** The point annotations one line draws. */
export interface AnnotationGroup {
  /** The line: the only event, or the events merged. */
  readonly annotation: PointAnnotation;
  readonly count: number;
}

const sameLine = (a: PointAnnotation['line'], b: PointAnnotation['line']) =>
  a?.width === b?.width && a?.dash === b?.dash;

/** Several events as one line at `at`: shared styles kept, else Kibana's fallbacks, with the Scene's default annotation color. */
const merge = (
  events: readonly PointAnnotation[],
  at: number,
  scene: XyScene
): PointAnnotation => {
  const first = events[0]!;
  const labels = [
    ...new Set(events.flatMap(({ text, label }) => text ?? label ?? [])),
  ];
  const { header } = first.tooltip;
  const sameColor = events.every(({ color }) => color === first.color);
  return {
    kind: 'point',
    at,
    atText: events.every(({ atText }) => atText === first.atText)
      ? first.atText
      : formatAxisValue(scene, scene.axes.x, at),
    ...(labels.length === 0 ? {} : { label: labels.join(', ') }),
    ...(sameColor
      ? { color: first.color, ink: first.ink }
      : { color: scene.chrome.textSubdued, ink: scene.subduedInk }),
    ...(first.line && events.every(({ line }) => sameLine(line, first.line))
      ? { line: first.line }
      : {}),
    tooltip: {
      ...(header !== undefined &&
      events.every(({ tooltip }) => tooltip.header === header)
        ? { header }
        : {}),
      entries: events.flatMap(({ tooltip }) => tooltip.entries),
    },
  };
};

/**
 * Each point annotation layer's line, by layer position: a group at its first event's position, and `null` at the others'.
 * Buckets are the x axis's {@link bucketWidthOf bucket width} wide, starting at the first x position with data; without a width, only events at one x group.
 */
export const annotationGroups = (
  scene: XyScene
): ReadonlyMap<number, AnnotationGroup | null> => {
  const width = bucketWidthOf(scene);
  const origin = numericXs(scene)[0] ?? 0;
  const startOf = (at: number) =>
    width === undefined
      ? at
      : origin + Math.floor((at - origin) / width) * width;
  const buckets = new Map<
    number,
    { position: number; events: PointAnnotation[] }
  >();
  scene.layers.forEach((layer, position) => {
    if (layer.kind !== 'annotation' || layer.annotation.kind !== 'point') {
      return;
    }
    const start = startOf(layer.annotation.at);
    const bucket = buckets.get(start);
    if (bucket) {
      bucket.events.push(layer.annotation);
    } else {
      buckets.set(start, { position, events: [layer.annotation] });
    }
  });
  // Kibana centers a group on a bar chart's bucket.
  const offset =
    width !== undefined && seriesOf(scene).some(({ mark }) => mark === 'bar')
      ? width / 2
      : 0;
  const groups = new Map<number, AnnotationGroup | null>();
  for (const [start, { position, events }] of buckets) {
    groups.set(position, {
      annotation:
        events.length === 1 ? events[0]! : merge(events, start + offset, scene),
      count: events.length,
    });
  }
  scene.layers.forEach((layer, position) => {
    if (
      layer.kind === 'annotation' &&
      layer.annotation.kind === 'point' &&
      !groups.has(position)
    ) {
      groups.set(position, null);
    }
  });
  return groups;
};
