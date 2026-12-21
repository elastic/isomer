/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { formatAxisValue } from '../../scene/format_axis';
import type { Cell } from '../../schema/data';
import { resolveChart } from '../resolve_chart';

import { resolve, seriesIn, splitBars, xy } from './resolve.fixtures';
import type { XyScene } from './scene';
import { schema, type XyChartNode } from './schema';

describe('xy series and categories', () => {
  it('uses the exact y entry color on each axis', () => {
    const scene = resolve(
      xy({
        layers: [
          {
            kind: 'data',
            mark: 'line',
            x: 'x',
            y: [
              { column: 'y', color: { light: '#ff0000', dark: '#ff0000' } },
              {
                column: 'y',
                axis: 'y2',
                color: { light: '#00ff00', dark: '#00ff00' },
              },
            ],
          },
        ],
      })
    );
    expect(seriesIn(scene).map(({ color }) => color)).toEqual([
      '#ff0000',
      '#00ff00',
    ]);
  });

  it('separates raw categories with identical labels and preserves selections', () => {
    const node = splitBars([
      ['a', 's', 1],
      ['b', 's', 2],
      [null, 's', 3],
      ['(null)', 's', 4],
    ]);
    node.data.display = { x: ['same', 'same', '(null)', '(null)'] };
    expect(schema.safeParse(node).success).toBe(true);
    const scene = resolveChart(node, { scheme: 'light' });
    expect(scene.categories.map(({ label }) => label)).toEqual([
      'same',
      'same',
      '(null)',
      '(null)',
    ]);
    expect(new Set(scene.categories.map(({ x }) => x)).size).toBe(4);
    expect(
      scene.categories.map(({ selection }) => selection?.values.x)
    ).toEqual(['a', 'b', null, '(null)']);
    expect(seriesIn(scene)[0]?.marks.map(({ y }) => y)).toEqual([1, 2, 3, 4]);
  });

  it('ignores inherited entries in color maps', () => {
    const node = splitBars([
      ['x', 'constructor', 1],
      ['x', '__proto__', 2],
    ]);
    node.colors = { byKey: {} };
    expect(
      seriesIn(resolveChart(node, { scheme: 'light' })).map(
        ({ color }) => color
      )
    ).toEqual(['#00BDA0', '#93F0D9']);
  });

  it('indexes grouping for a large ordinal series', () => {
    const node = splitBars(
      Array.from({ length: 10000 }, (_, index) => [`x${index}`, 'A', index])
    );
    const scene = resolveChart(node, { scheme: 'light' });
    const marks = seriesIn(scene)[0]!.marks;
    expect(marks).toHaveLength(10000);
    expect(marks[9999]?.label).toBe('9,999');
  });
});

describe('stack groups', () => {
  it('stacks every stacked series on an axis in one group', () => {
    const bars = (axis?: 'y2') => ({
      kind: 'data' as const,
      mark: 'bar' as const,
      stack: 'stacked' as const,
      x: 'x',
      y: [{ column: 'y', ...(axis ? { axis } : {}) }],
    });
    const scene = resolve(xy({ layers: [bars(), bars(), bars('y2')] }));
    expect(seriesIn(scene).map(({ stack }) => stack?.group)).toEqual([
      'y',
      'y',
      'y2',
    ]);
  });
});

describe('hidden series', () => {
  it.each(['stacked', 'percentage'] as const)(
    'marks a %s series hidden and leaves its stacking to the engine',
    (stack) => {
      const node = splitBars([
        ['x', 'A', 1000],
        ['x', 'B', 20],
        ['only A', 'A', 5],
      ]);
      node.layers = [
        {
          kind: 'data',
          mark: 'bar',
          stack,
          x: 'x',
          splitBy: 's',
          y: [{ column: 'y' }],
        },
      ];
      node.interactions = { initial: { hiddenSeries: ['A'] } };
      const scene = resolveChart(node, { scheme: 'light' });
      expect(
        seriesIn(scene).map(({ marks }) => marks.map(({ y }) => y))
      ).toEqual([[1000, 5], [20]]);
      expect(scene.legend.items.map(({ hidden }) => hidden)).toEqual([
        true,
        false,
      ]);
      expect(scene.categories.map(({ label }) => label)).toEqual([
        'x',
        'only A',
      ]);
    }
  );

  it('names the y column in split keys and labels when more than one layer splits', () => {
    const node = splitBars([
      ['x', 'A', 1],
      ['x', 'B', 2],
    ]);
    node.data.columns.push({
      id: 'z',
      label: 'Z',
      type: 'number',
      role: 'metric',
    });
    node.data.rows = node.data.rows.map((row) => [...row, 3]);
    node.layers = [
      { kind: 'data', mark: 'bar', x: 'x', splitBy: 's', y: [{ column: 'y' }] },
      {
        kind: 'data',
        mark: 'line',
        x: 'x',
        splitBy: 's',
        y: [{ column: 'z' }],
      },
    ];
    node.colors = { byKey: { 'y:A': { light: '#0000FF', dark: '#0000FF' } } };
    node.interactions = { initial: { hiddenSeries: ['z:B'] } };
    const { legend } = resolve(node);
    expect(
      legend.items.map(({ key, label, hidden }) => ({ key, label, hidden }))
    ).toEqual([
      { key: 'y:A', label: 'A - Y', hidden: false },
      { key: 'y:B', label: 'B - Y', hidden: false },
      { key: 'z:A', label: 'A - Z', hidden: false },
      { key: 'z:B', label: 'B - Z', hidden: true },
    ]);
    expect(legend.items[0]?.color).toBe('#0000FF');
  });

  it('gives series that share a key its color and hidden state', () => {
    const node = xy({
      layers: [
        { kind: 'data', mark: 'bar', x: 'x', y: [{ column: 'y' }] },
        { kind: 'data', mark: 'line', x: 'x', y: [{ column: 'y' }] },
      ],
      colors: { byKey: { y: { light: '#0000FF', dark: '#0000FF' } } },
      interactions: { initial: { hiddenSeries: ['y'] } },
    });
    const { legend } = resolve(node);
    expect(
      legend.items.map(({ key, color, hidden }) => ({ key, color, hidden }))
    ).toEqual([
      { key: 'y', color: '#0000FF', hidden: true },
      { key: 'y', color: '#0000FF', hidden: true },
    ]);
  });

  it('keeps an axis for reference lines when its series are hidden', () => {
    const node = splitBars([
      ['x', 'A', 10],
      ['x', 'B', 20],
    ]);
    node.layers = [
      {
        kind: 'data',
        mark: 'bar',
        x: 'x',
        splitBy: 's',
        y: [{ column: 'y', axis: 'y2' }],
      },
      { kind: 'referenceLines', lines: [{ value: 50, axis: 'y2' }] },
    ];
    node.interactions = { initial: { hiddenSeries: ['A', 'B'] } };
    const scene = resolveChart(node, { scheme: 'light' });
    expect(scene.axes.y2?.position).toBe('right');
  });

  it('keeps an axis that only a reference line is on', () => {
    const node = xy();
    node.layers = [
      ...node.layers,
      { kind: 'referenceLines', lines: [{ value: 50, axis: 'y2' }] },
    ];
    const scene = resolveChart(node, { scheme: 'light' });
    expect(scene.axes.y2?.position).toBe('right');
  });

  it('keeps the y axis, label and split of a split layer with no rows', () => {
    const node = splitBars([]);
    const scene = resolveChart(node, { scheme: 'light' });
    expect(scene.axes.y?.position).toBe('left');
    expect(scene.summary).toBe('Y by X and Split, with no data.');
  });

  it('keeps a percentage axis when every stacked series is hidden', () => {
    const node = splitBars([
      ['x', 'A', 10],
      ['x', 'B', 20],
    ]);
    node.layers = [
      {
        kind: 'data',
        mark: 'bar',
        stack: 'percentage',
        x: 'x',
        splitBy: 's',
        y: [{ column: 'y' }],
      },
      { kind: 'referenceLines', lines: [{ value: 0.8 }] },
    ];
    node.interactions = { initial: { hiddenSeries: ['A', 'B'] } };
    const scene = resolveChart(node, { scheme: 'light' });
    expect(formatAxisValue(scene, scene.axes.y!, 1)).toBe('100%');
  });
});

describe('xy rows without an x', () => {
  it('leaves them out without disturbing x order or the legend statistics', () => {
    const node = xy({
      data: {
        columns: [
          { id: 'x', label: 'X', type: 'number', role: 'metric' },
          { id: 'y', label: 'Y', type: 'number', role: 'metric' },
        ],
        rows: [
          [10, 100],
          [null, 1],
          [1, 10],
          [null, 2],
          [5, 50],
          [0, 0],
        ],
      },
      legend: { statistics: ['first_value', 'last_value'] },
    });
    const scene = resolve(node);
    expect(seriesIn(scene)[0]!.marks.map(({ x }) => x)).toEqual([0, 1, 5, 10]);
    expect(scene.legend.items[0]!.statistics).toEqual([
      expect.objectContaining({ value: '0' }),
      expect.objectContaining({ value: '100' }),
    ]);
  });
});

describe('xy missing categories', () => {
  const at = (xs: number[], changes: Partial<XyChartNode> = {}) =>
    resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: xs.map((x) => [x, 1]),
        },
        axes: { x: { scale: 'linear', interval: 5 } },
        ...changes,
      })
    );

  it('lists the interval buckets no row reaches, labelled as categories are', () => {
    expect(at([0, 5, 20, 25]).missingCategories).toEqual([
      { x: 10, label: '10' },
      { x: 15, label: '15' },
    ]);
  });

  it('lists none with no interval, off its grid, past as many as are present, or under display strings', () => {
    expect(
      at([0, 5, 15], { axes: { x: { scale: 'linear' } } })
    ).not.toHaveProperty('missingCategories');
    expect(at([0, 5, 12])).not.toHaveProperty('missingCategories');
    expect(at([0, 5, 30])).not.toHaveProperty('missingCategories');
    expect(at([0, 5, 10])).not.toHaveProperty('missingCategories');
    const displayed = at([0, 5, 15]);
    expect(displayed.missingCategories).toHaveLength(1);
    expect(
      resolve(
        xy({
          data: {
            columns: [
              { id: 'x', label: 'X', type: 'number', role: 'metric' },
              { id: 'y', label: 'Y', type: 'number', role: 'metric' },
            ],
            rows: [
              [0, 1],
              [5, 1],
              [15, 1],
            ],
            display: { x: ['zero', 'five', 'fifteen'] },
          },
          axes: { x: { scale: 'linear', interval: 5 } },
        })
      )
    ).not.toHaveProperty('missingCategories');
  });
});

describe('xy partial buckets', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const columns = [
    { id: 'x', label: 'X', type: 'date', role: 'dimension' },
    { id: 'y', label: 'Y', type: 'number', role: 'metric' },
  ] as const;
  const partialsOf = (scene: XyScene) =>
    seriesIn(scene).map(({ marks }) =>
      marks.map(({ partial }) => partial ?? false)
    );
  it('reads no more rows than `data` holds when a layer’s range runs past them', () => {
    const scene = resolve(
      xy({
        layers: [
          {
            kind: 'data',
            mark: 'line',
            x: 'x',
            y: [{ column: 'y' }],
            rows: [1, 5_000_000_000],
          },
        ],
      })
    );
    expect(seriesIn(scene)[0]!.marks.map(({ x }) => x)).toEqual([1, 2]);
  });

  // An hourly line at DAY and DAY + HOUR, and daily bars at 0 and DAY, queried to DAY + 12 h.
  const twoLayers = (interval?: number) =>
    resolve(
      xy({
        data: {
          columns: [...columns],
          rows: [
            [DAY, 1],
            [DAY + HOUR, 2],
            [0, 3],
            [DAY, 4],
          ],
        },
        layers: [
          {
            kind: 'data',
            mark: 'line',
            x: 'x',
            y: [{ column: 'y' }],
            rows: [0, 2],
          },
          {
            kind: 'data',
            mark: 'bar',
            x: 'x',
            y: [{ column: 'y' }],
            rows: [2, 4],
          },
        ],
        ...(interval === undefined ? {} : { axes: { x: { interval } } }),
        style: { partialBuckets: { from: 0, to: DAY + 12 * HOUR } },
      })
    );

  it('measures each layer by its own spacing', () => {
    const scene = twoLayers();
    expect(partialsOf(scene)).toEqual([
      [false, false],
      [false, true],
    ]);
  });

  it('narrows a stated interval to each layer’s spacing', () => {
    const scene = twoLayers(2 * DAY);
    expect(partialsOf(scene)).toEqual([
      [false, false],
      [false, true],
    ]);
    expect(scene.axes.x.interval).toBe(2 * DAY);
  });

  it('keeps a stated interval no wider than a layer’s spacing', () => {
    // Daily bars measured as 12 h buckets end at 12:00 and DAY + 12 h, inside the range.
    const scene = twoLayers(HOUR / 2);
    expect(partialsOf(scene)).toEqual([
      [false, false],
      [false, false],
    ]);
  });

  it('measures hourly marks under a stated daily interval as hourly, as the axis does', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [...columns],
          rows: [0, 1, 2, 3, 4, 5].map((hour) => [hour * HOUR, hour]),
        },
        axes: { x: { interval: DAY } },
        style: { partialBuckets: { from: 0, to: 5 * HOUR + HOUR / 2 } },
      })
    );
    // Only the 05:00 bucket, which ends at 06:00, crosses 05:30.
    expect(partialsOf(scene)).toEqual([
      [false, false, false, false, false, true],
    ]);
    expect(scene.axes.x.interval).toBe(DAY);
  });
});

describe('xy time axis rows', () => {
  const YEAR = 365.25 * 24 * 3_600_000;
  const xAxisOf = (
    times: readonly number[],
    orientation: 'vertical' | 'horizontal',
    x: NonNullable<XyChartNode['axes']>['x'] = {},
    mark: 'line' | 'bar' = 'line'
  ) =>
    resolve(
      xy({
        orientation,
        layers: [{ kind: 'data', mark, x: 'x', y: [{ column: 'y' }] }],
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'dimension' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: times.map((at, index) => [at, index]),
        },
        axes: { x: { scale: 'temporal', labelOrientation: 'angled', ...x } },
      })
    ).axes.x;
  const at = Date.UTC(2026, 10, 3);
  const hourly = [0, 1, 2, 3].map((hour) => at + hour * 3_600_000);

  it.each([
    ['hourly marks', hourly, {}],
    ['one mark with a stated interval', [at], { interval: 3_600_000 }],
    ['four centuries', [at - 400 * YEAR, at - 399 * YEAR, at], {}],
    [
      'yearly marks under a decade bucket',
      [at, at + YEAR],
      { interval: 10 * YEAR },
    ],
    [
      'a calendar decade, a day longer than ten Julian years',
      [2000, 2010].map((year) => Date.UTC(year, 0)),
      {},
    ],
  ] as const)(
    'draws a vertical chart’s time axis on two rows, level whatever `labelOrientation` states, for %s',
    (_, times, x) => {
      const vertical = xAxisOf(times, 'vertical', x);
      expect(vertical.twoRows).toBe(true);
      expect(vertical.labelRotation).toBe(0);
      const horizontal = xAxisOf(times, 'horizontal', x);
      expect(horizontal.twoRows).toBeUndefined();
      expect(horizontal.labelRotation).toBe(-45);
    }
  );

  it.each([
    ['one mark and no interval', [at], {}],
    ['six centuries', [at - 600 * YEAR, at - 599 * YEAR, at], {}],
    [
      'a custom domain of six centuries',
      hourly,
      { domain: { kind: 'custom', min: at - 600 * YEAR, max: at } },
    ],
    ['a bucket of twenty years', [at - 40 * YEAR, at - 20 * YEAR, at], {}],
  ] as const)(
    'keeps one row and `labelOrientation` where no time raster fits, for %s',
    (_, times, x) => {
      const axis = xAxisOf(times, 'vertical', x);
      expect(axis.twoRows).toBeUndefined();
      expect(axis.labelRotation).toBe(-45);
    }
  );

  it('counts the bucket a single bar series fills past its last x toward the span', () => {
    const start = at - 500 * YEAR + YEAR / 2;
    const times = [start, start + YEAR, at];
    expect(xAxisOf(times, 'vertical', {}, 'line').twoRows).toBe(true);
    expect(xAxisOf(times, 'vertical', {}, 'bar').twoRows).toBeUndefined();
  });

  it('keeps one row and `labelOrientation` on a vertical chart’s linear x axis', () => {
    const axis = xAxisOf([0, 1, 2], 'vertical', { scale: 'linear' });
    expect(axis.twoRows).toBeUndefined();
    expect(axis.labelRotation).toBe(-45);
  });
});

describe('xy time axis over a non-date column', () => {
  it('prints dates on the axis and in category labels', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'dimension' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [[Date.UTC(2026, 10, 6), 1]],
        },
        axes: { x: { scale: 'temporal' } },
      })
    );
    const at = Date.UTC(2026, 10, 6, 12);
    expect(formatAxisValue(scene, scene.axes.x, at)).toMatch(/^Nov 6, 2026/);
    expect(scene.categories[0]!.label).toMatch(/^Nov 6, 2026/);
  });

  it('keeps a format the x column states', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            {
              id: 'x',
              label: 'X',
              type: 'date',
              role: 'dimension',
              format: { kind: 'text' },
            },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [['2026-11-06T00:00:00Z', 1]],
        },
      })
    );
    expect(scene.categories[0]!.label).toBe('2026-11-06T00:00:00Z');
  });
});

describe('legend, points and selections', () => {
  it('omits selections without rows', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [{ id: 'y', label: 'Y', type: 'number', role: 'metric' }],
          rows: [],
        },
        layers: [{ kind: 'data', mark: 'line', y: [{ column: 'y' }] }],
        interactions: { select: ['series', 'legend'] },
      })
    );
    expect(seriesIn(scene)[0]?.selection).toBeUndefined();
    expect(scene.legend.items[0]?.selection).toBeUndefined();
  });

  it('preserves display text for cell statistics and summary extrema', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [0, null],
            [1, 4],
            [2, 2],
            [3, 6],
            [4, null],
          ],
          display: {
            y: [
              'missing start',
              'four widgets',
              'two widgets',
              'six widgets',
              'missing end',
            ],
          },
        },
        legend: {
          statistics: [
            'min',
            'max',
            'first_value',
            'last_value',
            'first_non_null_value',
            'last_non_null_value',
            'current_and_last_value',
          ],
        },
      })
    );
    expect(scene.legend.items[0]?.statistics.map(({ value }) => value)).toEqual(
      [
        'two widgets',
        'six widgets',
        'missing start',
        'missing end',
        'four widgets',
        'six widgets',
        'missing end',
      ]
    );
    expect(scene.summary).toContain('from two widgets to six widgets');
  });

  it('calculates every legend statistic independently', () => {
    const scene = resolve(
      xy({
        legend: {
          statistics: [
            'min',
            'max',
            'avg',
            'median',
            'range',
            'last_value',
            'last_non_null_value',
            'first_value',
            'first_non_null_value',
            'difference',
            'difference_percentage',
            'count',
            'total',
            'standard_deviation',
            'variance',
            'distinct_count',
            'current_and_last_value',
          ],
        },
      })
    );
    expect(scene.legend.items[0]?.statistics.map(({ value }) => value)).toEqual(
      [
        '2',
        '6',
        '4',
        '4',
        '4',
        '6',
        '6',
        '2',
        '2',
        '4',
        '66.7%',
        '3',
        '12',
        '2',
        '4',
        '3',
        '6',
      ]
    );
  });

  it.each([
    [
      [null, null],
      ['(null)', '(null)', '(null)', '(null)', '(null)', '0', '0', '0'],
    ],
    [
      [0, 0],
      ['0', '(null)', '(null)', '0', '0', '2', '1', '0'],
    ],
    [
      [3, null],
      ['3', '0', '0.0%', '(null)', '(null)', '1', '1', '3'],
    ],
  ])('handles null, zero and single statistics: %j', (ys, expected) => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: ys.map((y, index) => [index, y]),
        },
        legend: {
          statistics: [
            'median',
            'difference',
            'difference_percentage',
            'variance',
            'standard_deviation',
            'count',
            'distinct_count',
            'total',
          ],
        },
      })
    );
    expect(scene.legend.items[0]?.statistics.map(({ value }) => value)).toEqual(
      expected
    );
  });

  it('passes over 0 for the first and last non-null values', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [0, 0],
            [1, 4],
            [2, 8],
            [3, 0],
          ],
        },
        legend: {
          statistics: [
            'first_value',
            'first_non_null_value',
            'last_non_null_value',
            'difference',
            'difference_percentage',
          ],
        },
      })
    );
    expect(scene.legend.items[0]?.statistics.map(({ value }) => value)).toEqual(
      ['0', '4', '8', '4', '50.0%']
    );
  });

  it('reads first and last values at the chart’s first and last x position', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 's', label: 'S', type: 'string', role: 'dimension' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [0, 'a', 1],
            [1, 'a', 2],
            [2, 'a', 3],
            [1, 'b', 5],
            [2, 'b', 6],
            [3, 'b', 7],
          ],
        },
        layers: [
          {
            kind: 'data',
            mark: 'line',
            x: 'x',
            y: [{ column: 'y' }],
            splitBy: 's',
          },
        ],
        legend: {
          statistics: [
            'first_value',
            'last_value',
            'current_and_last_value',
            'last_non_null_value',
          ],
        },
      })
    );
    expect(
      scene.legend.items.map(({ statistics }) =>
        statistics.map(({ value }) => value)
      )
    ).toEqual([
      ['1', '(null)', '(null)', '3'],
      ['(null)', '7', '7', '7'],
    ]);
  });

  it('reads the first row at the first x and the last row at the last x', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [1, 3],
            [1, 5],
            [2, 7],
            [2, 9],
          ],
        },
        legend: {
          statistics: ['first_value', 'last_value', 'current_and_last_value'],
        },
      })
    );
    expect(scene.legend.items[0]?.statistics.map(({ value }) => value)).toEqual(
      ['3', '9', '9']
    );
  });

  it('shows no statistics on an ordinal x axis', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'string', role: 'dimension' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            ['a', 1],
            ['b', 2],
          ],
        },
        legend: { statistics: ['avg', 'count'] },
      })
    );
    expect(scene.legend.items[0]?.statistics).toEqual([]);
  });

  it('passes automatic points to the engine', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [0, 1],
            [1, 2],
            [1000000, 3],
          ],
        },
      })
    );
    expect(seriesIn(scene)[0]?.points).toBe('auto');
  });
});

describe('visibility, cell identity and bounds', () => {
  const dates = (rows: Cell[][], changes: Partial<XyChartNode> = {}) =>
    xy({
      data: {
        columns: [
          { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
          { id: 'y', label: 'Y', type: 'number', role: 'metric' },
        ],
        rows,
      },
      ...changes,
    });

  it('orders ordinal categories by row, whatever the split', () => {
    const scene = resolve(
      splitBars([
        ['q1', 'a', 1],
        ['q2', 'b', 2],
        ['q3', 'a', 3],
      ])
    );
    expect(scene.categories.map(({ label }) => label)).toEqual([
      'q1',
      'q2',
      'q3',
    ]);
  });

  it('keeps hidden series in x positions and leaves them out of the summary', () => {
    const node = splitBars([
      [0, 'a', 1],
      [1, 'a', 2],
      [1000, 'b', 999],
    ]);
    node.data.columns[0] = {
      id: 'x',
      label: 'X',
      type: 'number',
      role: 'metric',
    };
    node.interactions = {
      select: ['category'],
      initial: { hiddenSeries: ['b'] },
    };
    const scene = resolve(node);
    expect(scene.categories.map(({ x }) => x)).toEqual([0, 1, 1000]);
    expect(scene.summary).toContain('from 1 to 2');
  });

  it('selects only the rows a series drew', () => {
    const node = splitBars([
      [0, 'a', 1],
      [null, 'a', 2],
      [null, 'b', 3],
    ]);
    node.data.columns[0] = {
      id: 'x',
      label: 'X',
      type: 'number',
      role: 'metric',
    };
    node.interactions = { select: ['series', 'legend'] };
    const scene = resolve(node);
    expect(seriesIn(scene).map(({ selection }) => selection?.rows)).toEqual([
      [0],
      undefined,
    ]);
    expect(scene.legend.items.map(({ selection }) => selection?.rows)).toEqual([
      [0],
      undefined,
    ]);
    expect(scene.summary).toContain('from 1 to 1');
  });

  it('treats date-times for one instant as one value, whatever their offset', () => {
    const node = splitBars([
      ['q1', '1970-01-01T00:00:00Z', 1],
      ['q2', '1970-01-01T01:00:00+01:00', 2],
    ]);
    node.data.columns[1] = {
      id: 's',
      label: 'When',
      type: 'date',
      role: 'dimension',
    };
    expect(seriesIn(resolve(node)).map(({ key }) => key)).toEqual([
      '1970-01-01T00\\:00\\:00Z',
    ]);
    const scene = resolve(
      dates(
        [
          ['1970-01-01T00:00:00Z', 1],
          ['1970-01-01T01:00:00+01:00', 2],
          ['1970-01-02T00:00:00Z', 3],
        ],
        { interactions: { select: ['category'] } }
      )
    );
    expect(scene.categories[0]?.selection?.rows).toEqual([0, 1]);
  });

  it('keeps a custom log domain', () => {
    expect(
      resolve(
        xy({
          axes: {
            y: { scale: 'log', domain: { kind: 'custom', min: 1, max: 100 } },
          },
        })
      ).axes.y?.domain
    ).toEqual({ kind: 'custom', min: 1, max: 100 });
  });

  it.each([{ min: 5 }, { max: 100 }] as const)(
    'states a one-sided custom y domain %j as the data domain, from zero except on a log axis, with that end fixed and unrounded',
    (bound) => {
      const domainOf = (y: NonNullable<XyChartNode['axes']>['y']) =>
        resolve(
          xy({ axes: { y: { ...y, domain: { kind: 'custom', ...bound } } } })
        ).axes.y?.domain;
      expect(domainOf({ rounding: true })).toEqual({
        kind: 'data',
        includeZero: true,
        rounding: false,
        ...bound,
      });
      expect(domainOf({ scale: 'log' })).toEqual({
        kind: 'data',
        includeZero: false,
        rounding: false,
        ...bound,
      });
    }
  );

  it('labels the axis and annotations in the x format and its time zone', () => {
    const at = Date.parse('2026-01-01T06:00:00Z');
    const node = dates(
      [
        [at, 1],
        [at + 6 * 3_600_000, 2],
      ],
      {
        layers: [
          { kind: 'data', mark: 'line', x: 'x', y: [{ column: 'y' }] },
          {
            kind: 'annotations',
            events: [
              { kind: 'point', at },
              { kind: 'range', from: at, to: at + 3_600_000 },
            ],
          },
        ],
      }
    );
    node.data.columns[0]!.format = {
      kind: 'date',
      timeZone: 'Asia/Kolkata',
      timeStyle: 'short',
    };
    const scene = resolve(node);
    expect(scene.axes.x.timeZone).toBe('Asia/Kolkata');
    expect(formatAxisValue(scene, scene.axes.x, at)).toMatch(/^11:30\s?AM$/);
    const times = scene.layers.flatMap((layer) => {
      if (layer.kind !== 'annotation') {
        return [];
      }
      const { annotation } = layer;
      return annotation.kind === 'point'
        ? [annotation.atText, annotation.tooltip.header ?? '']
        : [annotation.fromText, annotation.toText];
    });
    expect(times.map((time) => time.replace(/\s/g, ' '))).toEqual([
      '11:30 AM',
      '11:30 AM',
      '11:30 AM',
      '12:30 PM',
    ]);
  });

  it('reads legend statistics past the largest double as missing', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [0, Number.MAX_VALUE],
            [1, Number.MAX_VALUE],
          ],
        },
        legend: {
          statistics: ['avg', 'median', 'standard_deviation', 'total', 'max'],
        },
      })
    );
    const values = scene.legend.items[0]!.statistics.map(({ value }) => value);
    expect(values.slice(0, 4)).toEqual([
      '(null)',
      '(null)',
      '(null)',
      '(null)',
    ]);
    expect(values[4]).not.toBe('(null)');
  });

  it('reads a difference percentage past the largest double as missing', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [0, -Number.MAX_VALUE],
            [1, Number.MAX_VALUE],
          ],
        },
        legend: { statistics: ['difference_percentage'] },
      })
    );
    expect(scene.legend.items[0]!.statistics[0]!.value).toBe('(null)');
  });

  it('keeps the median of two subnormal values', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            {
              id: 'y',
              label: 'Y',
              type: 'number',
              role: 'metric',
              format: { kind: 'number', notation: 'compact' },
            },
          ],
          rows: [
            [0, Number.MIN_VALUE],
            [1, Number.MIN_VALUE],
          ],
        },
        legend: { statistics: ['median'] },
      })
    );
    expect(scene.legend.items[0]?.statistics[0]?.value).toMatch(/^0\.0+5$/);
  });

  it('draws a -0 x cell at 0', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [-0, 1],
            [1, 2],
          ],
        },
      })
    );
    expect(Object.is(seriesIn(scene)[0]?.marks[0]?.x, 0)).toBe(true);
  });
});
