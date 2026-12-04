/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { resolveChart } from '../resolve_chart';

import type { MetricNode } from './schema';

const withBackground = (background: MetricNode['background']): MetricNode => ({
  type: 'metric',
  data: {
    columns: [
      { id: 'v', label: 'Value', type: 'number', role: 'metric' },
      { id: 'max', label: 'Max', type: 'number', role: 'metric' },
    ],
    rows: [[5, 10]],
  },
  value: { column: 'v', color: { light: '#f00', dark: '#f00' } },
  background,
});
const buckets = (): MetricNode => ({
  type: 'metric',
  data: {
    columns: [
      { id: 'b', label: 'Bucket', type: 'string', role: 'dimension' },
      { id: 'v', label: 'Value', type: 'number', role: 'metric' },
    ],
    rows: [
      ['a:b', 10],
      [null, 20],
    ],
  },
  breakdown: { column: 'b' },
  value: { column: 'v' },
});
const blue = { light: '#0000FF', dark: '#0000FF' };
const red = { light: '#FF0000', dark: '#FF0000' };

describe('metric colors', () => {
  it('excludes a band’s upper bound except on the last band', () => {
    const node = buckets();
    node.value.color = 'bands';
    node.colors = {
      bands: [
        { from: 0, to: 10, color: blue },
        { from: 10, to: 20, color: red },
      ],
    };
    const backgrounds = (bands: NonNullable<MetricNode['colors']>['bands']) =>
      resolveChart(
        { ...node, colors: { bands } },
        { scheme: 'light' }
      ).tiles.map(({ background }) => background);
    expect(backgrounds(node.colors.bands)).toEqual(['#FF0000', '#FF0000']);
    expect(backgrounds([{ from: 0, to: 10, color: blue }])).toEqual([
      '#0000FF',
      '#FFFFFF',
    ]);
  });

  describe('percentage bands', () => {
    const bands = [
      { to: 50, color: blue },
      { from: 50, to: 100, color: red },
    ];
    const backgroundsOf = (node: MetricNode) =>
      resolveChart(
        {
          ...node,
          value: { ...node.value, color: 'bands', bandsRange: 'percentage' },
          colors: { bands },
        },
        { scheme: 'light' }
      ).tiles.map(({ background, progress }) => progress?.color ?? background);

    it('colors a tile at its bar’s maximum with the last band', () => {
      const node = withBackground({ kind: 'bar', max: 'max' });
      node.data.rows = [[10, 10]];
      expect(backgroundsOf(node)).toEqual(['#FF0000']);
    });

    it('places a lone value at 50, between 0 and twice itself', () => {
      const node = withBackground(undefined);
      expect(backgroundsOf(node)).toEqual(['#FF0000']);
      node.data.rows = [[-5, 10]];
      expect(backgroundsOf(node)).toEqual(['#FF0000']);
    });

    it('gives a tile in an empty range the first band', () => {
      const lone = withBackground(undefined);
      lone.data.rows = [[0, 10]];
      const barAtZero = withBackground({ kind: 'bar', max: 'max' });
      barAtZero.data.rows = [[5, 0]];
      const equal = buckets();
      equal.data.rows = [
        ['a', 7],
        ['b', 7],
      ];
      expect(backgroundsOf(lone)).toEqual(['#0000FF']);
      expect(backgroundsOf(barAtZero)).toEqual(['#0000FF']);
      expect(backgroundsOf(equal)).toEqual(['#0000FF', '#0000FF']);
    });
  });

  it('resolves escaped and missing metric bucket colors', () => {
    const node = buckets();
    node.colors = { byKey: { 'a\\:b': blue, '\\null': { token: 'axis' } } };
    const scene = resolveChart(node, { scheme: 'light' });
    expect(scene.tiles.map(({ background }) => background)).toEqual([
      '#0000FF',
      '#E3E8F2',
    ]);
  });

  it('chooses text against the composited metric background', () => {
    const node = buckets();
    node.value.color = { light: '#00000000', dark: '#FFFFFF00' };
    expect(resolveChart(node, { scheme: 'dark' }).tiles[0]?.value.color).toBe(
      '#B4C1D5'
    );
    expect(resolveChart(node, { scheme: 'light' }).tiles[0]?.value.color).toBe(
      '#384861'
    );
  });

  it('ignores inherited entries in color maps', () => {
    const node = buckets();
    node.data.rows = [['constructor', 1]];
    node.colors = { byKey: {} };
    expect(resolveChart(node, { scheme: 'light' }).tiles[0]?.background).toBe(
      '#FFFFFF'
    );
  });
});

describe('metric overlays', () => {
  const trendOf = (): MetricNode['background'] => ({
    kind: 'trend',
    x: 't',
    y: 'v',
    data: {
      columns: [
        { id: 't', label: 'Time', type: 'date', role: 'dimension' },
        { id: 'v', label: 'Value', type: 'number', role: 'metric' },
      ],
      rows: [
        [0, 1],
        [1, 2],
      ],
    },
  });

  describe.each(['light', 'dark'] as const)('in %s', (scheme) => {
    const uncolored = withBackground(undefined);
    delete uncolored.value.color;
    const plain = resolveChart(uncolored, { scheme }).tiles[0]!;

    it.each([undefined, 'background', 'value'] as const)(
      'paints the bar or trend, on a plain tile, with applyColorTo %s',
      (applyColorTo) => {
        for (const background of [
          { kind: 'bar', max: 'max' } as const,
          trendOf(),
        ]) {
          const node = withBackground(background);
          node.value.applyColorTo = applyColorTo;
          const tile = resolveChart(node, { scheme }).tiles[0]!;
          expect(tile.progress?.color ?? tile.trend?.color).toBe('#ff0000');
          expect(tile.background).toBe(plain.background);
          expect(tile.value.color).toBe(plain.value.color);
        }
      }
    );

    it('fills a tile with no bar or trend', () => {
      expect(
        resolveChart(withBackground(undefined), { scheme }).tiles[0]!.background
      ).toBe('#ff0000');
    });
  });

  it('reads multivalue values and bar maxima at their first non-null value', () => {
    const tile = resolveChart(
      {
        ...withBackground({ kind: 'bar', max: 'max' }),
        data: {
          columns: [
            {
              id: 'v',
              label: 'V',
              type: 'number',
              role: 'metric',
              multivalue: true,
            },
            {
              id: 'max',
              label: 'Max',
              type: 'number',
              role: 'metric',
              multivalue: true,
            },
          ],
          rows: [
            [
              [5, 6],
              [10, 20],
            ],
          ],
        },
      },
      { scheme: 'light' }
    ).tiles[0]!;
    expect(tile.progress?.fraction).toBe(0.5);
  });
});

describe('metric trends', () => {
  it('matches separately allocated multivalue trend buckets', () => {
    const node = buckets();
    node.data.columns[0]!.multivalue = true;
    node.data.rows = [[['a', 'b'], 10]];
    node.background = {
      kind: 'trend',
      breakdown: 'b',
      x: 'x',
      y: 'v',
      data: {
        columns: [
          ...node.data.columns,
          { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
        ],
        rows: [
          [['a', 'b'], 1, 0],
          [['a', 'b'], 2, 1000],
          [['c'], 3, 2000],
        ],
      },
    };
    expect(
      resolveChart(node, { scheme: 'light' }).tiles[0]?.trend?.points
    ).toEqual([
      { x: 0, y: 1 },
      { x: 1000, y: 2 },
    ]);
  });

  it('adapts multivalue metric trend coordinates', () => {
    const node = withBackground({
      kind: 'trend',
      x: 't',
      y: 'v',
      data: {
        columns: [
          {
            id: 't',
            label: 'Time',
            type: 'date',
            role: 'dimension',
            multivalue: true,
          },
          {
            id: 'v',
            label: 'Value',
            type: 'number',
            role: 'metric',
            multivalue: true,
          },
        ],
        rows: [
          [
            [null, 1000, 2000],
            [null, 5, 10],
          ],
        ],
      },
    });
    expect(
      resolveChart(node, { scheme: 'light' }).tiles[0]?.trend?.points
    ).toEqual([{ x: 1000, y: 5 }]);
  });
});

describe('metric bounds and identity', () => {
  const max = Number.MAX_VALUE;

  it('colors percentage bands as the bottom band across a range past the largest double', () => {
    const node = buckets();
    node.data.rows = [
      ['lo', -max],
      ['hi', max],
    ];
    node.value.color = 'bands';
    node.value.bandsRange = 'percentage';
    node.colors = {
      bands: [
        { from: 10, to: 50, color: blue },
        { from: 50, color: red },
      ],
    };
    expect(
      resolveChart(node, { scheme: 'light' }).tiles.map(
        ({ background }) => background
      )
    ).toEqual(['#0000FF', '#0000FF']);
  });

  it('colors percentage bands across subnormal values', () => {
    const node = buckets();
    node.data.rows = [
      ['lo', 1.5e-323],
      ['hi', 2e-323],
    ];
    node.value.color = 'bands';
    node.value.bandsRange = 'percentage';
    node.colors = {
      bands: [
        { to: 50, color: blue },
        { from: 50, color: red },
      ],
    };
    expect(
      resolveChart(node, { scheme: 'light' }).tiles.map(
        ({ background }) => background
      )
    ).toEqual(['#0000FF', '#FF0000']);
  });

  it('keeps secondary text readable on a colored tile', () => {
    const node = withBackground(undefined);
    node.value.color = { light: '#516381', dark: '#98A8C3' };
    node.secondary = { column: 'max' };
    for (const scheme of ['light', 'dark'] as const) {
      const [tile] = resolveChart(node, { scheme }).tiles;
      expect(tile?.secondary?.color).not.toBe(tile?.background);
    }
  });

  it('plots a number trend x past the Date range', () => {
    const node = withBackground({
      kind: 'trend',
      x: 'i',
      y: 'v',
      data: {
        columns: [
          { id: 'i', label: 'Index', type: 'number', role: 'dimension' },
          { id: 'v', label: 'Value', type: 'number', role: 'metric' },
        ],
        rows: [
          [1e16, 1],
          [2e16, 2],
        ],
      },
    });
    expect(
      resolveChart(node, { scheme: 'light' }).tiles[0]?.trend?.points
    ).toHaveLength(2);
  });

  it('widens a single-point trend', () => {
    const node = withBackground({
      kind: 'trend',
      x: 't',
      y: 'v',
      data: {
        columns: [
          { id: 't', label: 'Time', type: 'date', role: 'dimension' },
          { id: 'v', label: 'Value', type: 'number', role: 'metric' },
        ],
        rows: [[5, 7]],
      },
    });
    const trend = resolveChart(node, { scheme: 'light' }).tiles[0]?.trend;
    expect(trend?.xDomain[0]).toBeLessThan(trend!.xDomain[1]);
    expect(trend?.yDomain[0]).toBeLessThan(trend!.yDomain[1]);
  });

  it.each([8.64e15, -8.64e15])(
    'keeps a single-point trend at %s within the Date range',
    (epoch) => {
      const node = withBackground({
        kind: 'trend',
        x: 't',
        y: 'v',
        data: {
          columns: [
            { id: 't', label: 'Time', type: 'date', role: 'dimension' },
            { id: 'v', label: 'Value', type: 'number', role: 'metric' },
          ],
          rows: [[epoch, 7]],
        },
      });
      const [low, high] = resolveChart(node, { scheme: 'light' }).tiles[0]!
        .trend!.xDomain;
      expect(low).toBeLessThan(high);
      expect(low).toBeGreaterThanOrEqual(-8.64e15);
      expect(high).toBeLessThanOrEqual(8.64e15);
    }
  );

  it('matches trend rows whose breakdown column has another type', () => {
    const node: MetricNode = {
      type: 'metric',
      data: {
        columns: [
          { id: 'd', label: 'Day', type: 'number', role: 'dimension' },
          { id: 'v', label: 'Value', type: 'number', role: 'metric' },
        ],
        rows: [[1_700_000_000_000, 1]],
      },
      breakdown: { column: 'd' },
      value: { column: 'v' },
      background: {
        kind: 'trend',
        breakdown: 'd',
        x: 't',
        y: 'v',
        data: {
          columns: [
            { id: 'd', label: 'Day', type: 'date', role: 'dimension' },
            { id: 't', label: 'Time', type: 'date', role: 'dimension' },
            { id: 'v', label: 'Value', type: 'number', role: 'metric' },
          ],
          rows: [
            [1_700_000_000_000, 0, 1],
            [1_700_000_000_000, 1000, 2],
          ],
        },
      },
    };
    expect(
      resolveChart(node, { scheme: 'light' }).tiles[0]?.trend?.points
    ).toEqual([
      { x: 0, y: 1 },
      { x: 1000, y: 2 },
    ]);
  });

  it('matches a trend breakdown that encodes one instant differently', () => {
    const node: MetricNode = {
      type: 'metric',
      data: {
        columns: [
          { id: 'd', label: 'Day', type: 'date', role: 'dimension' },
          { id: 'v', label: 'Value', type: 'number', role: 'metric' },
        ],
        rows: [[0, 1]],
      },
      breakdown: { column: 'd' },
      value: { column: 'v' },
      background: {
        kind: 'trend',
        breakdown: 'd',
        x: 't',
        y: 'v',
        data: {
          columns: [
            { id: 'd', label: 'Day', type: 'date', role: 'dimension' },
            { id: 't', label: 'Time', type: 'date', role: 'dimension' },
            { id: 'v', label: 'Value', type: 'number', role: 'metric' },
          ],
          rows: [
            ['1970-01-01T00:00:00Z', 0, 1],
            ['1970-01-01T00:00:00Z', 1000, 2],
          ],
        },
      },
    };
    expect(
      resolveChart(node, { scheme: 'light' }).tiles[0]?.trend?.points
    ).toHaveLength(2);
  });

  it('resolves a trend that tiles of one breakdown value share once', () => {
    const node: MetricNode = {
      ...buckets(),
      data: {
        columns: buckets().data.columns,
        rows: [
          ['a', 10],
          ['a', 20],
        ],
      },
      background: {
        kind: 'trend',
        breakdown: 'b',
        x: 't',
        y: 'v',
        data: {
          columns: [
            { id: 'b', label: 'Bucket', type: 'string', role: 'dimension' },
            { id: 't', label: 'Time', type: 'date', role: 'dimension' },
            { id: 'v', label: 'Value', type: 'number', role: 'metric' },
          ],
          rows: [
            ['a', 0, 1],
            ['a', 1000, 2],
          ],
        },
      },
    };
    const [first, second] = resolveChart(node, { scheme: 'light' }).tiles.map(
      ({ trend }) => trend!
    );
    expect(second!.points).toBe(first!.points);
    expect(second!.xDomain).toBe(first!.xDomain);
    expect(second!.yDomain).toBe(first!.yDomain);
  });
});

describe('a metric with nothing to draw', () => {
  const resolve = (rows: MetricNode['data']['rows']) => {
    const node = buckets();
    return resolveChart(
      { ...node, data: { ...node.data, rows } },
      { scheme: 'light' }
    );
  };

  it('says so with no rows', () => {
    const scene = resolve([]);
    expect(scene.tiles).toEqual([]);
    expect(scene.empty).toEqual({
      reason: 'noResults',
      text: 'No results found',
    });
  });

  it('draws a tile for a row, whether or not its value is missing', () => {
    expect(resolve([['a', 10]])).not.toHaveProperty('empty');
    const missing = resolve([['a', null]]);
    expect(missing).not.toHaveProperty('empty');
    expect(missing.tiles).toHaveLength(1);
  });
});
