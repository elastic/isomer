/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../../pack';

import { xyChartFromSeries } from './from_series';

const runtime = createIsomerRuntime({ packs: [chartsPack] });

const errorsOf = (node: unknown) =>
  runtime
    .validate({ type: 'view', body: [node as never] })
    .errors.map(({ path, message }) => `${path}: ${message}`);

const T0 = Date.UTC(2026, 10, 3, 0, 0);
const T1 = Date.UTC(2026, 10, 3, 0, 5);
const T2 = Date.UTC(2026, 10, 3, 0, 10);

describe('xyChartFromSeries', () => {
  it('pivots series into rows sorted by time, with null where a series has no point', () => {
    const node = xyChartFromSeries({
      title: 'Latency',
      axis: 'time',
      mark: 'bar',
      stack: 'stacked',
      format: { kind: 'duration', input: 'milliseconds' },
      series: [
        {
          name: 'p50',
          points: [
            { x: '2026-11-03T00:10:00Z', y: 3 },
            { x: '2026-11-03T00:00:00Z', y: 1 },
          ],
        },
        {
          name: 'p99',
          color: { light: '#ff0000', dark: '#ff6666' },
          points: [
            { x: T1, y: 20 },
            { x: '2026-11-03T00:00', y: 10 },
          ],
        },
      ],
    });

    expect(node).toEqual({
      type: 'xyChart',
      title: 'Latency',
      data: {
        columns: [
          { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
          {
            id: 'series0',
            label: 'p50',
            type: 'number',
            role: 'metric',
            format: { kind: 'duration', input: 'milliseconds' },
          },
          {
            id: 'series1',
            label: 'p99',
            type: 'number',
            role: 'metric',
            format: { kind: 'duration', input: 'milliseconds' },
          },
        ],
        rows: [
          [T0, 1, 10],
          [T1, null, 20],
          [T2, 3, null],
        ],
      },
      layers: [
        {
          kind: 'data',
          mark: 'bar',
          stack: 'stacked',
          x: 'x',
          y: [
            { column: 'series0' },
            { column: 'series1', color: { light: '#ff0000', dark: '#ff6666' } },
          ],
        },
      ],
      axes: { x: { scale: 'temporal' } },
    });
    expect(errorsOf(node)).toEqual([]);
  });

  it('records each point it leaves out or changes, per series', () => {
    const node = xyChartFromSeries({
      axis: 'time',
      series: [
        {
          name: 'errors',
          points: [
            { x: '2026-11-03T00:00:00Z', y: 1 },
            { x: 'yesterday', y: 2 },
            { x: '2026-02-30T00:00:00Z', y: 3 },
            { x: '2026-11-03T00:00:00Z', y: 4 },
            { x: '2026-11-03T00:05:00Z', y: Number.NaN },
          ],
        },
      ],
    });

    expect(node.data.rows).toEqual([
      [T0, 4],
      [T1, null],
    ]);
    expect(node.losses).toEqual([
      {
        path: 'series[0].points',
        kind: 'dropped',
        note: '2 points are not at a time, so left out.',
      },
      {
        path: 'series[0].points',
        kind: 'dropped',
        note: '1 point repeats an earlier x value; the last point at each x is kept.',
      },
      {
        path: 'series[0].points',
        kind: 'dropped',
        note: '1 y value is not a finite number, so missing.',
      },
    ]);
    expect(errorsOf(node)).toEqual([]);
  });

  it('falls back to categories, in first-seen order, when no x is a time', () => {
    const node = xyChartFromSeries({
      axis: 'time',
      series: [
        {
          name: 'hosts',
          points: [
            { x: 'web-2', y: 5 },
            { x: 'web-1', y: 7 },
          ],
        },
      ],
      annotations: [{ at: '2026-11-03T00:00:00Z', label: 'Deploy' }],
    });

    expect(node.data.columns[0]).toEqual({
      id: 'x',
      label: 'Category',
      type: 'string',
      role: 'dimension',
    });
    expect(node.data.rows).toEqual([
      ['web-2', 5],
      ['web-1', 7],
    ]);
    expect(node.layers).toHaveLength(1);
    expect(node.axes).toEqual({ x: { scale: 'ordinal' } });
    expect(node.losses).toEqual([
      {
        path: 'axis',
        kind: 'approximated',
        note: 'No x value is a time, so the x axis draws categories.',
      },
      {
        path: 'annotations',
        kind: 'dropped',
        note: '1 annotation marks a time, and the x axis is not a time axis.',
      },
    ]);
    expect(errorsOf(node)).toEqual([]);
  });

  it('reads a category axis as text, with no axis loss', () => {
    const node = xyChartFromSeries({
      axis: 'category',
      xLabel: 'Status',
      series: [
        {
          name: 'count',
          points: [
            { x: 200, y: 90 },
            { x: '404', y: 4 },
          ],
        },
      ],
    });

    expect(node.data.columns[0]).toMatchObject({
      label: 'Status',
      type: 'string',
    });
    expect(node.data.rows).toEqual([
      ['200', 90],
      ['404', 4],
    ]);
    expect(node.losses).toBeUndefined();
    expect(errorsOf(node)).toEqual([]);
  });

  it('turns annotations into point and range events', () => {
    const node = xyChartFromSeries({
      axis: 'time',
      series: [{ name: 'cpu', points: [{ x: T0, y: 1 }] }],
      annotations: [
        { at: '2026-11-03', label: 'Deploy', icon: 'circle' },
        {
          at: T2,
          to: T1,
          label: 'Incident',
          color: { light: '#00000033', dark: '#ffffff33' },
        },
        { at: T1, to: 'later', label: 'Open' },
        { at: 'soon', label: 'Lost' },
        { at: T0, to: T1, icon: 'alert' },
      ],
    });

    expect(node.layers[1]).toEqual({
      kind: 'annotations',
      events: [
        {
          kind: 'point',
          at: Date.UTC(2026, 10, 3),
          label: 'Deploy',
          icon: 'circle',
        },
        {
          kind: 'range',
          from: T1,
          to: T2,
          label: 'Incident',
          color: { light: '#00000033', dark: '#ffffff33' },
        },
        { kind: 'point', at: T1, label: 'Open' },
        { kind: 'range', from: T0, to: T1 },
      ],
    });
    expect(node.losses).toEqual([
      {
        path: 'annotations[2].to',
        kind: 'approximated',
        note: 'The range does not end at a time, so it is marked at its start.',
      },
      {
        path: 'annotations[3].at',
        kind: 'dropped',
        note: 'The annotation does not start at a time, so it is left out.',
      },
      {
        path: 'annotations[4].icon',
        kind: 'dropped',
        note: 'A range draws no marker.',
      },
    ]);
    expect(errorsOf(node)).toEqual([]);
  });

  it('leaves a line unstacked, with a loss', () => {
    const node = xyChartFromSeries({
      axis: 'category',
      stack: 'percentage',
      series: [{ name: 'a', points: [{ x: 'x', y: 1 }] }],
    });

    expect(node.layers[0]).not.toHaveProperty('stack');
    expect(node.losses).toEqual([
      {
        path: 'stack',
        kind: 'dropped',
        note: 'Only `bar` and `area` marks stack, so the lines are unstacked.',
      },
    ]);
    expect(errorsOf(node)).toEqual([]);
  });

  it('builds a valid empty chart from series with no points', () => {
    const node = xyChartFromSeries({
      axis: 'time',
      series: [{ name: 'a', points: [] }],
    });

    expect(node.data.rows).toEqual([]);
    expect(node.axes).toEqual({ x: { scale: 'temporal' } });
    expect(errorsOf(node)).toEqual([]);
  });

  it('throws without a series', () => {
    expect(() => xyChartFromSeries({ axis: 'time', series: [] })).toThrow(
      RangeError
    );
  });
});
