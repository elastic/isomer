/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { resolve, xy } from './resolve.fixtures';

describe('xy summary', () => {
  it('states a range only when every value is on one axis in one format', () => {
    const columns = [
      { id: 'x', label: 'X', type: 'number', role: 'metric' },
      { id: 'a', label: 'A', type: 'number', role: 'metric' },
      { id: 'b', label: 'B', type: 'number', role: 'metric' },
    ] as const;
    const rows = [
      [0, 1, 1000],
      [1, 2, 2000],
    ];
    const both = (axis: 'y' | 'y2') =>
      resolve(
        xy({
          data: { columns: [...columns], rows },
          layers: [
            {
              kind: 'data',
              mark: 'line',
              x: 'x',
              y: [{ column: 'a' }, { column: 'b', axis }],
            },
          ],
        })
      ).summary;
    expect(both('y')).toBe('A and B by X, from 1 to 2,000.');
    expect(both('y2')).toBe('A and B by X.');
  });

  it('names only the y columns a reader can see', () => {
    const node = xy({
      data: {
        columns: [
          { id: 'x', label: 'X', type: 'number', role: 'metric' },
          { id: 'a', label: 'A', type: 'number', role: 'metric' },
          { id: 'b', label: 'B', type: 'number', role: 'metric' },
        ],
        rows: [
          [0, 1, 1000],
          [1, 2, 2000],
        ],
      },
      layers: [
        {
          kind: 'data',
          mark: 'line',
          x: 'x',
          y: [{ column: 'a' }, { column: 'b' }],
        },
      ],
      interactions: { initial: { hiddenSeries: ['b'] } },
    });
    expect(resolve(node).summary).toBe('A by X, from 1 to 2.');
  });
});

describe('an xy chart with nothing to draw', () => {
  const noResults = { reason: 'noResults', text: 'No results found' };
  const { columns } = xy().data;

  it('says so with no rows, and with no y value', () => {
    expect(resolve(xy({ data: { columns, rows: [] } })).empty).toEqual(
      noResults
    );
    expect(
      resolve(
        xy({
          data: {
            columns,
            rows: [
              [0, null],
              [1, null],
            ],
          },
        })
      ).empty
    ).toEqual(noResults);
  });

  it('says so with reference lines and no mark', () => {
    const scene = resolve(
      xy({
        data: { columns, rows: [] },
        layers: [
          ...xy().layers,
          { kind: 'referenceLines', lines: [{ value: 3 }] },
        ],
      })
    );
    expect(scene.empty).toEqual(noResults);
  });

  it('draws a chart with one y value', () => {
    expect(resolve(xy())).not.toHaveProperty('empty');
    expect(
      resolve(
        xy({
          data: {
            columns,
            rows: [
              [0, null],
              [1, 4],
            ],
          },
        })
      )
    ).not.toHaveProperty('empty');
  });
});
