/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { XyScene } from '@elastic/isomer-primitives-charts/scene';
import { unescapeMarkup } from '@elastic/isomer-primitives-charts/testing';

import { annotationGroups } from './annotation_groups';

/** A line marker as drawn: its text, and the fill its glyph paints with, if it has one. */
export interface DrawnMarker {
  readonly text: string;
  readonly glyph: string | undefined;
}

const order = (markers: DrawnMarker[]) =>
  markers.sort(
    (a, b) =>
      a.text.localeCompare(b.text) ||
      (a.glyph ?? '').localeCompare(b.glyph ?? '')
  );

/**
 * The markers the contract asks for: every point annotation line, a group of
 * events in one bucket drawing one, with the renderer's default glyph when it
 * names none and its count when it groups several, and every reference line with a glyph or text.
 */
export const sceneMarkers = (scene: XyScene): DrawnMarker[] => {
  const groups = annotationGroups(scene);
  return order(
    scene.layers.flatMap((layer, position): DrawnMarker[] => {
      if (layer.kind === 'annotation' && layer.annotation.kind === 'point') {
        const group = groups.get(position);
        if (!group) {
          return [];
        }
        const { text = '', color } = group.annotation;
        return [
          group.count > 1
            ? { text: String(group.count), glyph: undefined }
            : { text, glyph: color },
        ];
      }
      if (layer.kind === 'referenceLine') {
        const { icon, label, color } = layer.line;
        return icon === undefined && label === undefined
          ? []
          : [
              {
                text: label ?? '',
                glyph: icon === undefined ? undefined : color,
              },
            ];
      }
      return [];
    })
  );
};

/** Each `echAnnotation__marker` in a static drawing's markup. */
export const markupMarkers = (markup: string): DrawnMarker[] =>
  order(
    markup
      .split('class="echAnnotation__marker"')
      .slice(1)
      .map((rest) => {
        const marker = rest.slice(
          rest.indexOf('>') + 1,
          rest.indexOf('</div></div>')
        );
        const fills = [...marker.matchAll(/<path [^>]*fill="([^"]+)"/g)].map(
          ([, fill]) => fill!
        );
        return {
          // Glyphs hold no text, so the marker's text is its text nodes.
          text: unescapeMarkup(
            [...marker.matchAll(/>([^<]*)</g)].map(([, run]) => run).join('')
          ),
          glyph: fills[0],
        };
      })
  );

/** Each `.echAnnotation__marker` in a drawn chart. */
export const domMarkers = (container: HTMLElement): DrawnMarker[] =>
  order(
    [...container.querySelectorAll('.echAnnotation__marker')].map((marker) => ({
      text: [...marker.querySelectorAll('span')]
        .map(({ textContent }) => textContent ?? '')
        .join(''),
      glyph: marker.querySelector('path')?.getAttribute('fill') ?? undefined,
    }))
  );
