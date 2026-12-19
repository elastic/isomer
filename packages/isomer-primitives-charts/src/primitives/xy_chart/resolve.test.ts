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

import type { XyScene } from './scene';
import { schema, type XyChartNode } from './schema';

const seriesIn = (scene: XyScene) =>
  scene.layers.flatMap((layer) =>
    layer.kind === 'series' ? [layer.series] : []
  );
const xy = (changes: Partial<XyChartNode> = {}): XyChartNode => ({
  type: 'xyChart',
  data: {
    columns: [
      { id: 'x', label: 'X', type: 'number', role: 'metric' },
      { id: 'y', label: 'Y', type: 'number', role: 'metric' },
    ],
    rows: [
      [0, 2],
      [1, 4],
      [2, 6],
    ],
  },
  layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'y' }] }],
  ...changes,
});
const resolve = (node: XyChartNode) =>
  resolveChart(node, { scheme: 'light', size: { width: 480, height: 240 } });
const splitBars = (rows: Cell[][]): XyChartNode => ({
  type: 'xyChart',
  data: {
    columns: [
      { id: 'x', label: 'X', type: 'string', role: 'dimension' },
      { id: 's', label: 'Split', type: 'string', role: 'dimension' },
      { id: 'y', label: 'Y', type: 'number', role: 'metric' },
    ],
    rows,
  },
  layers: [
    {
      kind: 'data',
      mark: 'bar',
      x: 'x',
      splitBy: 's',
      y: [{ column: 'y' }],
      stack: 'stacked',
    },
  ],
  interactions: { select: ['category'] },
});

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

describe('xy axes', () => {
  const timed = (rows: Cell[][], interval?: number) =>
    xy({
      data: {
        columns: [
          { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
          { id: 'y', label: 'Y', type: 'number', role: 'metric' },
        ],
        rows,
      },
      ...(interval === undefined ? {} : { axes: { x: { interval } } }),
      style: { partialBuckets: { from: 0, to: 1500 } },
    });
  const partials = (scene: XyScene) =>
    seriesIn(scene)[0]?.marks.map(({ partial }) => partial ?? false);

  it('marks partial buckets by the stated interval and passes it to the x axis', () => {
    const inferred = resolve(timed([[0, 1]]));
    expect(partials(inferred)).toEqual([false]);
    expect(inferred.axes.x).not.toHaveProperty('interval');
    const stated = resolve(timed([[0, 1]], 60_000));
    expect(partials(stated)).toEqual([true]);
    expect(stated.axes.x.interval).toBe(60_000);
  });

  it('infers the interval from the smallest x spacing only when none is stated', () => {
    const rows = [
      [0, 1],
      [1000, 2],
    ];
    expect(partials(resolve(timed(rows)))).toEqual([false, true]);
    const stated = resolve(timed(rows, 500));
    expect(partials(stated)).toEqual([false, false]);
    expect(stated.axes.x.interval).toBe(500);
  });

  it('ignores a stated interval on an ordinal x axis', () => {
    const node = timed([[0, 1]], 60_000);
    node.axes = { x: { scale: 'ordinal', interval: 60_000 } };
    const scene = resolve(node);
    expect(scene.axes.x).not.toHaveProperty('interval');
    expect(partials(scene)).toEqual([false]);
  });

  it('inherits reference-line formats from the relevant axes, drawn or not', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            {
              id: 'x',
              label: 'Date',
              type: 'date',
              role: 'dimension',
              format: { kind: 'date', year: 'numeric' },
            },
            {
              id: 'y',
              label: 'Percent',
              type: 'number',
              role: 'metric',
              format: { kind: 'percent' },
            },
          ],
          rows: [[0, 0.8]],
        },
        layers: [
          { kind: 'data', mark: 'line', x: 'x', y: [{ column: 'y' }] },
          {
            kind: 'referenceLines',
            lines: [
              { axis: 'x', value: 0, showText: true },
              { value: 0.8, showText: true },
              { value: 0.8, showText: true, format: { kind: 'number' } },
              { value: 0.8 },
              { value: 0.8, label: 'SLO' },
            ],
          },
        ],
      })
    );
    expect(
      scene.layers.flatMap((layer) =>
        layer.kind === 'referenceLine'
          ? [[layer.line.label, layer.line.valueText]]
          : []
      )
    ).toEqual([
      ['1970', '1970'],
      ['80%', '80%'],
      ['0.8', '0.8'],
      [undefined, '80%'],
      ['SLO', '80%'],
    ]);
  });

  it('includes zero for bars and areas, and fits line-only full axes', () => {
    for (const mark of ['line', 'bar', 'area'] as const) {
      const scene = resolve(
        xy({
          data: {
            columns: [{ id: 'y', label: 'Y', type: 'number', role: 'metric' }],
            rows: [[40], [90]],
          },
          layers: [{ kind: 'data', mark, y: [{ column: 'y' }] }],
          axes: { y: { rounding: false } },
        })
      );
      expect(scene.axes.y?.domain).toEqual({
        kind: 'data',
        includeZero: mark !== 'line',
        rounding: false,
      });
    }
  });

  it('states `axes.y.tickFormat` on the axis and leaves the column format', () => {
    const compact = { kind: 'number', notation: 'compact' } as const;
    const node = xy({
      data: {
        columns: [
          {
            id: 'y',
            label: 'Y',
            type: 'number',
            role: 'metric',
            format: { kind: 'number' },
          },
        ],
        rows: [[4210], [3400]],
      },
      layers: [{ kind: 'data', mark: 'line', y: [{ column: 'y' }] }],
      axes: { y: { tickFormat: compact } },
    });
    const { axes } = resolveChart(node, { scheme: 'light' });
    expect(axes.y?.tickFormat).toEqual(compact);
    expect(axes.y?.format).toEqual({ kind: 'number' });
    expect(
      resolveChart({ ...node, axes: {} }, { scheme: 'light' }).axes.y
    ).not.toHaveProperty('tickFormat');
  });

  it('rounds continuous x domains unless disabled or custom', () => {
    const node = splitBars([
      [1.2, 'A', 1],
      [9.1, 'A', 2],
    ]);
    node.data.columns[0]!.type = 'number';
    node.layers = [
      { kind: 'data', mark: 'line', x: 'x', y: [{ column: 'y' }] },
    ];
    expect(resolveChart(node, { scheme: 'light' }).axes.x.domain).toEqual({
      kind: 'data',
      includeZero: false,
      rounding: true,
    });
    node.axes = { x: { rounding: false } };
    expect(resolveChart(node, { scheme: 'light' }).axes.x.domain).toEqual({
      kind: 'data',
      includeZero: false,
      rounding: false,
    });
    node.axes.x!.domain = { kind: 'custom', min: 1.3, max: 8.7 };
    node.axes.x!.rounding = true;
    expect(resolveChart(node, { scheme: 'light' }).axes.x.domain).toEqual({
      kind: 'custom',
      min: 1.3,
      max: 8.7,
    });
  });

  it.each(['linear', 'temporal'] as const)(
    'diagnoses a string x column incompatible with an explicit %s scale',
    (scale) => {
      const node = xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'string', role: 'dimension' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [['not a coordinate', 1]],
        },
        axes: { x: { scale } },
      });
      expect(() => resolve(node)).toThrow(/x column "x".*axis/);
    }
  );

  it.each([
    [
      'stacked values past the largest double',
      splitBars([
        ['a', 's', Number.MAX_VALUE],
        ['a', 't', Number.MAX_VALUE],
      ]),
    ],
    [
      'bars spanning the whole double range',
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'number', role: 'metric' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            [-Number.MAX_VALUE, 1],
            [Number.MAX_VALUE, 2],
          ],
        },
        layers: [{ kind: 'data', mark: 'bar', x: 'x', y: [{ column: 'y' }] }],
      }),
    ],
  ])('keeps %s finite', (_, node) => {
    const scene = resolve(schema.parse(node));
    expect(JSON.parse(JSON.stringify(scene))).toEqual(scene);
  });

  it('accepts representable strings and missing cells on an explicit temporal axis', () => {
    const scene = resolve(
      xy({
        data: {
          columns: [
            { id: 'x', label: 'X', type: 'string', role: 'dimension' },
            { id: 'y', label: 'Y', type: 'number', role: 'metric' },
          ],
          rows: [
            ['2026-11-06T00:00:00Z', 1],
            [null, 2],
          ],
        },
        axes: { x: { scale: 'temporal' } },
      })
    );
    expect(seriesIn(scene)[0]?.marks.map(({ x }) => x)).toEqual([
      Date.parse('2026-11-06T00:00:00Z'),
    ]);
  });

  it.each([-8.64e15, 8.64e15])(
    'resolves a singleton at the valid Date boundary %s',
    (epoch) => {
      for (const timeZone of ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12']) {
        const node = xy({
          data: {
            columns: [
              { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
              { id: 'y', label: 'Y', type: 'number', role: 'metric' },
            ],
            rows: [[epoch, 1]],
          },
        });
        expect(schema.safeParse(node).success).toBe(true);
        const scene = resolveChart(node, { scheme: 'light', timeZone });
        expect(seriesIn(scene)[0]?.marks[0]?.x).toBe(epoch);
        expect(scene.axes.x.timeZone).toBe(timeZone);
      }
    }
  );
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
