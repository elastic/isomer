/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { Cell } from '../../schema/data';
import { resolveChart } from '../resolve_chart';

import { resolve, seriesIn, splitBars, xy } from './resolve.fixtures';
import type { XyScene } from './scene';
import { schema } from './schema';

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
