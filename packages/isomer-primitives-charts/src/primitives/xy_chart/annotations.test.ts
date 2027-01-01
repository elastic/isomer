/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { resolveChart } from '../resolve_chart';

import { resolve, xy } from './resolve.fixtures';
import type { XyChartNode } from './schema';

describe('an unvalidated annotation time', () => {
  it('drops the annotation rather than drawing it at 1970', () => {
    const scene = resolve(
      xy({
        layers: [
          ...xy().layers,
          {
            kind: 'annotations',
            events: [
              { kind: 'point', at: 'not a time' },
              { kind: 'range', from: 0, to: 'not a time' },
              { kind: 'point', at: 1 },
            ],
          },
        ],
      })
    );
    expect(
      scene.layers.flatMap((layer) =>
        layer.kind === 'annotation' ? [layer.annotation] : []
      )
    ).toEqual([expect.objectContaining({ kind: 'point', at: 1 })]);
  });
});

describe('point annotation defaults', () => {
  it('leaves the icon to the engine and draws a 1 px solid line unless the node states its own', () => {
    const scene = resolve(
      xy({
        layers: [
          ...xy().layers,
          {
            kind: 'annotations',
            events: [
              { kind: 'point', at: 1 },
              {
                kind: 'point',
                at: 2,
                icon: 'flag',
                line: { width: 3, dash: 'dashed' },
              },
              { kind: 'point', at: 3, hidden: true },
            ],
          },
        ],
      })
    );
    expect(
      scene.layers.flatMap((layer) =>
        layer.kind === 'annotation' && layer.annotation.kind === 'point'
          ? [[layer.annotation.icon, layer.annotation.line]]
          : []
      )
    ).toEqual([
      [undefined, { width: 1, dash: 'solid' }],
      ['flag', { width: 3, dash: 'dashed' }],
    ]);
  });

  // Kibana's `getGroupedAnnotationTextColor`: Borealis `textParagraph` of whichever scheme contrasts more.
  it.each([
    ['light', '#D33115', '#B4C1D5', '#B4C1D5'],
    ['light', '#F6726A', '#384861', '#B4C1D5'],
    ['dark', '#D33115', '#B4C1D5', '#384861'],
  ] as const)(
    'states text on a %s %s annotation, and on the subdued color',
    (scheme, color, ink, subduedInk) => {
      const scene = resolveChart(
        xy({
          layers: [
            ...xy().layers,
            {
              kind: 'annotations',
              events: [
                { kind: 'point', at: 1, color: { light: color, dark: color } },
              ],
            },
          ],
        }),
        { scheme, size: { width: 480, height: 240 } }
      );
      if (scene.kind !== 'xy') {
        throw new Error('expected an xy Scene');
      }
      expect(
        scene.layers.flatMap((layer) =>
          layer.kind === 'annotation' && layer.annotation.kind === 'point'
            ? [layer.annotation.ink]
            : []
        )
      ).toEqual([ink]);
      expect(scene.subduedInk).toBe(subduedInk);
    }
  );
});

describe('annotation default colors', () => {
  // Lens fills a range with its point color at 10% opacity (`defaultAnnotationRangeColor`).
  it.each([
    ['light', '#516381', '#5163811A'],
    ['dark', '#98A8C3', '#98A8C31A'],
  ] as const)(
    'draws an uncolored point in subdued text and an uncolored range translucent (%s)',
    (scheme, point, range) => {
      const half = { light: '#ff000080', dark: '#ff000080' };
      const scene = resolveChart(
        xy({
          layers: [
            ...xy().layers,
            {
              kind: 'annotations',
              events: [
                { kind: 'point', at: 1 },
                { kind: 'range', from: 0, to: 1 },
                { kind: 'range', from: 0, to: 1, color: half },
              ],
            },
          ],
        }),
        { scheme }
      );
      const colors = scene.layers.flatMap((layer) =>
        layer.kind === 'annotation' ? [layer.annotation.color] : []
      );
      expect(colors).toEqual([point, range, '#ff000080']);
    }
  );
});

describe('named annotation colors', () => {
  // EUI Borealis `accent`; 0.1 opacity is alpha 0x1A, as Lens fills a range.
  it.each([
    ['light', '#BC1E70'],
    ['dark', '#EE72A6'],
  ] as const)(
    'draws accent, and a range at 10% opacity, in the %s scheme',
    (scheme, accent) => {
      const scene = resolveChart(
        xy({
          layers: [
            ...xy().layers,
            {
              kind: 'annotations',
              events: [
                { kind: 'point', at: 1, color: { named: 'accent' } },
                {
                  kind: 'range',
                  from: 0,
                  to: 1,
                  color: { named: 'accent', opacity: 0.1 },
                },
              ],
            },
          ],
        }),
        { scheme }
      );
      expect(
        scene.layers.flatMap((layer) =>
          layer.kind === 'annotation' ? [layer.annotation.color] : []
        )
      ).toEqual([accent, `${accent}1A`]);
    }
  );
});

describe('annotations in the legend', () => {
  const red = { light: '#ff0000', dark: '#ff0000' };
  const annotated = (legend?: XyChartNode['legend']): XyChartNode =>
    xy({
      layers: [
        ...xy().layers,
        {
          kind: 'annotations',
          events: [
            { kind: 'point', at: 1, label: 'Deploy', icon: 'flag', color: red },
            { kind: 'point', at: 2 },
            { kind: 'range', from: 0, to: 1, label: 'Incident', color: red },
            { kind: 'point', at: 2, label: 'Alert', color: red },
            { kind: 'point', at: 2, label: 'Deploy', icon: 'flag', color: red },
            { kind: 'point', at: 2, label: 'Hidden', hidden: true },
          ],
        },
      ],
      ...(legend ? { legend } : {}),
    });

  it('lists each shown, labelled annotation once, after showing the legend for one series', () => {
    const { legend } = resolve(annotated());
    expect(legend.visible).toBe(true);
    expect(legend.items).toHaveLength(1);
    expect(legend.annotations).toEqual([
      { kind: 'point', label: 'Deploy', color: '#ff0000', icon: 'flag' },
      { kind: 'range', label: 'Incident', color: '#ff0000' },
      { kind: 'point', label: 'Alert', color: '#ff0000' },
    ]);
  });

  it('lists none under `hide`, and `auto` then hides the legend for one series', () => {
    const { legend } = resolve(annotated({ annotations: 'hide' }));
    expect(legend.annotations).toEqual([]);
    expect(legend.visible).toBe(false);
  });

  it('lists none when no annotation has a label', () => {
    expect(resolve(xy()).legend).toMatchObject({
      visible: false,
      annotations: [],
    });
  });
});
