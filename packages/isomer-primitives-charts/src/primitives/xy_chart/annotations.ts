/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_FORMATS, toEpoch } from '../../format';
import { defaultRangeColor, resolveColor, textOn } from '../../theme';

import { yFormatOf } from './axes';
import type { XyContext } from './resolve';
import type {
  SceneAnnotation,
  SceneLegendAnnotation,
  SceneReferenceLine,
} from './scene';

// For an event that states none.
const DEFAULT_LINE = { width: 1, dash: 'solid' } as const;

/** Each layer's reference lines; empty for a layer of another kind. */
export const referenceLinesOf = (
  context: XyContext
): SceneReferenceLine[][] => {
  const { node, resolution, x } = context;
  return node.layers.map((layer) =>
    layer.kind === 'referenceLines'
      ? layer.lines.map((line) => {
          const valueText = resolution.formatAs(
            line.value,
            line.format ??
              (line.axis === 'x'
                ? x.format
                : yFormatOf(context, line.axis ?? 'y'))
          );
          const text = line.label ?? (line.showText ? valueText : undefined);
          return {
            axis: line.axis ?? 'y',
            value: line.value,
            valueText,
            ...(text === undefined ? {} : { label: text }),
            color: line.color
              ? resolveColor(line.color, resolution.scheme)
              : resolution.chrome.text,
            ...(line.fill ? { fill: line.fill } : {}),
            ...(line.icon ? { icon: line.icon } : {}),
            strokeWidth: line.strokeWidth ?? 1,
            strokeDash: line.strokeDash ?? 'solid',
            textPosition: line.textPosition ?? 'auto',
          };
        })
      : []
  );
};

/** Each layer's visible annotations; empty for a layer of another kind. */
export const annotationsOf = ({
  node,
  resolution,
  x,
}: XyContext): SceneAnnotation[][] =>
  node.layers.map((layer) =>
    layer.kind === 'annotations'
      ? layer.events.flatMap((event): SceneAnnotation[] => {
          if (event.hidden) {
            return [];
          }
          const color = event.color
            ? resolveColor(event.color, resolution.scheme)
            : event.kind === 'range'
              ? defaultRangeColor(resolution.chrome)
              : resolution.chrome.textSubdued;
          const when = (value: number) =>
            resolution.formatAs(
              value,
              x.scale === 'ordinal' ? DEFAULT_FORMATS.date : x.format
            );
          if (event.kind === 'point') {
            const at = toEpoch(event.at);
            if (at === undefined) {
              return [];
            }
            const atText = when(at);
            return [
              {
                kind: 'point',
                at,
                atText,
                ...(event.label === undefined ? {} : { label: event.label }),
                ...(event.text === undefined ? {} : { text: event.text }),
                color,
                ink: textOn(color, resolution.chrome.background),
                ...(event.icon === undefined ? {} : { icon: event.icon }),
                line: { ...(event.line ?? DEFAULT_LINE) },
                tooltip: {
                  header: atText,
                  entries: event.label
                    ? [{ label: event.label, value: '' }]
                    : [],
                },
              },
            ];
          }
          const from = toEpoch(event.from);
          const to = toEpoch(event.to);
          if (from === undefined || to === undefined) {
            return [];
          }
          const fromText = when(from);
          const toText = when(to);
          return [
            {
              kind: 'range',
              from,
              fromText,
              to,
              toText,
              ...(event.label === undefined ? {} : { label: event.label }),
              color,
              fill: event.fill ?? 'inside',
              tooltip: {
                header: `${fromText} → ${toText}`,
                entries: event.label ? [{ label: event.label, value: '' }] : [],
              },
            },
          ];
        })
      : []
  );

/** The labelled annotations a legend lists, in layer order, each kind, label, color and glyph once. */
export const legendAnnotationsOf = (
  annotations: readonly SceneAnnotation[]
): SceneLegendAnnotation[] => {
  const listed = new Map<string, SceneLegendAnnotation>();
  for (const annotation of annotations) {
    if (!annotation.label) {
      continue;
    }
    const { kind, label, color } = annotation;
    const entry: SceneLegendAnnotation =
      annotation.kind === 'point' && annotation.icon !== undefined
        ? { kind: 'point', label, color, icon: annotation.icon }
        : { kind, label, color };
    const key = JSON.stringify(entry);
    if (!listed.has(key)) {
      listed.set(key, entry);
    }
  }
  return [...listed.values()];
};
