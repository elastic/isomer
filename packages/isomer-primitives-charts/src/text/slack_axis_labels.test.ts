/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { resolveChart } from '../primitives/resolve_chart';
import type { XyChartNode } from '../primitives/xy_chart/schema';

import { categoryLabels } from './slack_axis_labels';

const labelsIn = (
  locale: string,
  epochs: readonly number[],
  timeZoneName?: 'short'
) => {
  const node: XyChartNode = {
    type: 'xyChart',
    data: {
      columns: [
        {
          id: 'x',
          label: 'Time',
          type: 'date',
          role: 'dimension',
          format: {
            kind: 'date',
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: 'UTC',
            ...(timeZoneName ? { timeZoneName } : {}),
          },
        },
        { id: 'v', label: 'Requests', type: 'number', role: 'metric' },
      ],
      rows: epochs.map((epoch, index) => [epoch, index]),
    },
    layers: [{ kind: 'data', mark: 'line', x: 'x', y: [{ column: 'v' }] }],
  };
  return categoryLabels(resolveChart(node, { scheme: 'light', locale }));
};

describe('the date time labels leave out, in other calendars', () => {
  it('names the year a calendar names by another part', () => {
    const t0 = Date.UTC(2026, 10, 3, 14);
    expect(labelsIn('zh-CN-u-ca-chinese', [t0, t0 + 300_000])).toEqual({
      labels: ['14:00', '14:05'],
      shared: '2026年九月25',
    });
  });

  it('states a shared zone name with the date, in the locale’s form', () => {
    const t0 = Date.UTC(2026, 10, 3, 14);
    expect(labelsIn('zh-CN-u-ca-chinese', [t0, t0 + 300_000], 'short')).toEqual(
      { labels: ['14:00', '14:05'], shared: '2026年九月25 UTC' }
    );
  });

  it('states no year that changes in the calendar, though not in the Gregorian', () => {
    // The Japanese era changed from Heisei to Reiwa on 1 May 2019.
    const apr30 = Date.UTC(2019, 3, 30);
    expect(labelsIn('en-u-ca-japanese', [apr30, apr30 + 86_400_000])).toEqual({
      labels: ['Apr 30', 'May 1'],
    });
  });
});
