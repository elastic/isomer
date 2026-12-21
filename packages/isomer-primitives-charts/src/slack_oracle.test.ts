/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isDeepStrictEqual } from 'node:util';

import { describe, expect, it } from 'vitest';

import type { XyChartNode } from './primitives/xy_chart/schema';
import {
  expectSlackChartOrTable,
  readSlack,
  sceneReading,
} from './slack_oracle.fixtures';
import { recording, runtime, view } from './surface_parity.fixtures';

describe('the Slack chart oracle', () => {
  const readingOf = (values: readonly number[]) => {
    const node: XyChartNode = {
      type: 'xyChart',
      title: 'Requests',
      data: {
        columns: [
          { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
          {
            id: 'v',
            label: 'Requests',
            type: 'number',
            role: 'metric',
            format: { kind: 'percent' },
          },
        ],
        rows: values.map((value, index) => [index * 3_600_000, value]),
      },
      layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'v' }] }],
    };
    const {
      scenes: [recorded],
    } = recording(() => runtime.surfaces.text.render(view(node)));
    return sceneReading(recorded!.scene)!;
  };
  const matches = (
    reading: ReturnType<typeof readingOf>,
    values: readonly number[]
  ) =>
    isDeepStrictEqual(
      {
        categories: reading.categories,
        series: [{ name: 'Requests', values: [...values] }],
      },
      reading
    );

  const thinned = (...peaks: number[]): XyChartNode => ({
    type: 'xyChart',
    title: 'Requests',
    data: {
      columns: [
        { id: 'x', label: 'Time', type: 'date', role: 'dimension' },
        ...peaks.map((_, index) => ({
          id: `v${index}`,
          label: `Requests ${index}`,
          type: 'number' as const,
          role: 'metric' as const,
        })),
      ],
      rows: Array.from({ length: 30 }, (_, row) => [
        row * 60_000,
        ...peaks.map((peak) => (row === peak ? 12 : 1)),
      ]),
    },
    layers: [
      {
        kind: 'data',
        mark: 'line',
        x: 'x',
        y: peaks.map((_, index) => ({ column: `v${index}` })),
      },
    ],
    slack: { thin: true },
  });
  const renderedSlack = (node: XyChartNode) => {
    const {
      output,
      scenes: [recorded],
    } = recording(() =>
      runtime.surfaces.slack.render(view(node), { heading: false })
    );
    return { read: readSlack(output.blocks), recorded: recorded! };
  };

  it('matches a thinned chart on a long date format as Slack draws it', () => {
    const { read, recorded } = renderedSlack(thinned(2));
    expect(read.charts).toHaveLength(1);
    const { data } = read.charts[0]!.chart.series![0]!;
    expect(data.map(({ value }) => value)).toEqual([
      1, 12, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    ]);
    expectSlackChartOrTable(read, recorded);
    expect(read.charts).toEqual([]);
  });

  it('reads no chart where no thinning keeps every peak', () => {
    const { read, recorded } = renderedSlack(thinned(2, 3));
    expect(sceneReading(recorded.scene, { thin: true })).toBeUndefined();
    expect(read.charts).toEqual([]);
  });

  it('reads a fractional percent as Slack draws it', () => {
    const reading = readingOf([0.42, 0.51]);
    expect(matches(reading, [42, 51])).toBe(true);
    expect(matches(reading, [0.42, 0.51])).toBe(false);
  });
});
