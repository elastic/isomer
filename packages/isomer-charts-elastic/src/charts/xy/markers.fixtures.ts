/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { XyScene } from '@elastic/isomer-primitives-charts/scene';
import { unescapeMarkup } from '@elastic/isomer-primitives-charts/testing';

import { elasticModule } from '../../shared/styles';

import { annotationGroups } from './annotation_groups';

/** A line marker as drawn: its text, the fill its glyph paints with, and its count badge's colors, if it has them. */
export interface DrawnMarker {
  readonly text: string;
  readonly glyph: string | undefined;
  readonly badge?: { readonly fill: string; readonly ink: string } | undefined;
}

const { fill: badgeFill, ink: badgeInk } = elasticModule.vars.badge;

/** The badge colors in an inline style, read as the browser or the markup holds them. */
const badgeOf = (
  value: (prop: string) => string | undefined
): DrawnMarker['badge'] => {
  const fill = value(badgeFill.propName);
  const ink = value(badgeInk.propName);
  return fill === undefined || ink === undefined ? undefined : { fill, ink };
};

const order = (markers: DrawnMarker[]) =>
  markers.sort(
    (a, b) =>
      a.text.localeCompare(b.text) ||
      (a.glyph ?? '').localeCompare(b.glyph ?? '')
  );

/**
 * The markers the contract asks for: every point annotation line, a group of
 * events in one bucket drawing one, with the renderer's default glyph when it
 * names none and its count on a badge in its colors when it groups several, `9+` past nine, and every reference line with a glyph or text.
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
        const { text = '', color, ink } = group.annotation;
        return [
          group.count > 1
            ? {
                text: group.count < 10 ? String(group.count) : '9+',
                glyph: undefined,
                badge: { fill: color, ink },
              }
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
          badge: badgeOf(
            (prop) =>
              new RegExp(`${prop}:([^;"]+)`).exec(marker)?.[1] ?? undefined
          ),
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
      badge: badgeOf(
        (prop) =>
          marker
            .querySelector<HTMLElement>(`[style*="${prop}"]`)
            ?.style.getPropertyValue(prop) || undefined
      ),
    }))
  );
