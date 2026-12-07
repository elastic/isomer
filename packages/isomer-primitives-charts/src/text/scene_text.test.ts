/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { describe, expect, it } from 'vitest';

import { resolveChart } from '../primitives/resolve_chart';
import { examples as xyExamples } from '../primitives/xy_chart/examples';
import type { XyScene, XySceneLayer } from '../primitives/xy_chart/scene';
import type { XyChartNode } from '../primitives/xy_chart/schema';
import { xyTimeSeriesScene } from '../scene/examples';

import { sceneEvents, sceneToMarkdown, sceneToText } from './scene_text';

// One empty column between two shown ones; a cell holding the empty-value text.
const withEmpty: XyScene = {
  ...xyTimeSeriesScene,
  summary: 'Count by host.',
  table: {
    columns: [
      {
        id: 'host',
        label: 'host.name',
        type: 'string',
        role: 'dimension',
        empty: false,
      },
      {
        id: 'note',
        label: 'Note',
        type: 'string',
        role: 'dimension',
        empty: true,
      },
      {
        id: 'count',
        label: 'Count | all',
        type: 'number',
        role: 'metric',
        empty: false,
      },
    ],
    rows: [
      {
        row: 0,
        cells: ['web-01', '(empty)', '12'],
        values: ['web-01', '', 12],
      },
      { row: 1, cells: ['(empty)', '(empty)', '3'], values: ['', '', 3] },
    ],
  },
};

describe('Scene text', () => {
  it('writes the summary, then the table in data order, without empty columns', () => {
    expect(sceneToText(withEmpty)).toBe(
      [
        'Count by host.',
        '',
        'host.name | Count | all',
        'web-01 | 12',
        '(empty) | 3',
      ].join('\n')
    );
  });

  it('writes the summary alone when the table has no rows', () => {
    expect(
      sceneToText({ ...withEmpty, table: { ...withEmpty.table, rows: [] } })
    ).toBe('Count by host.');
  });

  it('writes Markdown with an escaped GFM table', () => {
    expect(serializeMarkdown(sceneToMarkdown(withEmpty))).toBe(
      [
        'Count by host.',
        '',
        '| host.name | Count \\| all |',
        '| - | - |',
        '| web-01 | 12 |',
        '| (empty) | 3 |',
      ].join('\n')
    );
  });

  it('writes the footer row last, without empty columns', () => {
    const footed = {
      ...withEmpty,
      table: { ...withEmpty.table, footer: ['', 'Mean', 'Sum: 15'] },
    };
    expect(sceneToText(footed).split('\n').at(-1)).toBe(' | Sum: 15');
    expect(serializeMarkdown(sceneToMarkdown(footed)).split('\n').at(-1)).toBe(
      '| | Sum: 15 |'
    );
  });

  it('writes no table for a footer without rows', () => {
    expect(
      sceneToText({
        ...withEmpty,
        table: { ...withEmpty.table, rows: [], footer: ['', '', 'Sum: 0'] },
      })
    ).toBe('Count by host.');
  });

  it('carries every table string of a Scene', () => {
    const text = sceneToText(xyTimeSeriesScene);
    for (const { cells } of xyTimeSeriesScene.table.rows) {
      expect(text).toContain(cells.join(' | '));
    }
  });

  describe('an xy Scene’s annotations and reference lines', () => {
    const point = (
      atText: string,
      named: { label?: string; text?: string } = {}
    ): XySceneLayer => ({
      kind: 'annotation',
      annotation: {
        kind: 'point',
        at: 0,
        atText,
        ...named,
        color: '#000000',
        ink: '#ffffff',
        tooltip: { entries: [] },
      },
    });
    const range = (
      fromText: string,
      toText: string,
      label?: string
    ): XySceneLayer => ({
      kind: 'annotation',
      annotation: {
        kind: 'range',
        from: 0,
        fromText,
        to: 1,
        toText,
        ...(label === undefined ? {} : { label }),
        color: '#000000',
        fill: 'inside',
        tooltip: { entries: [] },
      },
    });
    const line = (valueText: string, label?: string): XySceneLayer => ({
      kind: 'referenceLine',
      line: {
        axis: 'y',
        value: 0,
        valueText,
        ...(label === undefined ? {} : { label }),
        color: '#000000',
        strokeWidth: 1,
        strokeDash: 'solid',
        textPosition: 'auto',
      },
    });
    const withHelpers = (...helpers: XySceneLayer[]): XyScene => ({
      ...withEmpty,
      layers: [...withEmpty.layers, ...helpers],
    });

    it('lists them after the sentences and before the table', () => {
      const scene = withHelpers(
        line('99.9%', 'SLO'),
        point('14:02 UTC', { label: 'checkout v2.14.3 deploy' }),
        range('14:30 UTC', '14:45 UTC', 'Incident')
      );
      expect(sceneToText(scene)).toBe(
        [
          'Count by host.',
          'Events: checkout v2.14.3 deploy at 14:02 UTC; Incident from 14:30 UTC to 14:45 UTC.',
          'Reference line: SLO at 99.9%.',
          '',
          'host.name | Count | all',
          'web-01 | 12',
          '(empty) | 3',
        ].join('\n')
      );
      expect(serializeMarkdown(sceneToMarkdown(scene))).toBe(
        [
          'Count by host.',
          '',
          'Events: checkout v2.14.3 deploy at 14:02 UTC; Incident from 14:30 UTC to 14:45 UTC.',
          '',
          'Reference line: SLO at 99.9%.',
          '',
          '| host.name | Count \\| all |',
          '| - | - |',
          '| web-01 | 12 |',
          '| (empty) | 3 |',
        ].join('\n')
      );
    });

    it('names each by what it carries, and its time or value alone without a name', () => {
      expect(
        sceneEvents(
          withHelpers(
            point('14:02', { text: 'Deploy' }),
            point('14:05'),
            range('14:30', '14:45'),
            line('80%', '80%'),
            line('50')
          )
        )
      ).toEqual([
        'Events: Deploy at 14:02; 14:05; 14:30 to 14:45.',
        'Reference lines: 80%; 50.',
      ]);
    });

    it('lists the events a node shows, as its axes format them, and not a hidden one', () => {
      const example = xyExamples.find(
        ({ name }) => name === 'Reference lines and annotations'
      )!.node;
      const node: XyChartNode = {
        ...example,
        layers: [
          ...example.layers,
          {
            kind: 'annotations',
            events: [
              {
                kind: 'point',
                at: '2026-11-03T01:00:00.000Z',
                label: 'Hidden',
                hidden: true,
              },
            ],
          },
        ],
      };
      const scene = resolveChart(node, { scheme: 'light' });
      expect(sceneEvents(scene)).toEqual([
        'Events: Deploy 1.42 at 02:00; Incident from 03:00 to 04:00.',
        'Reference line: SLO at 80%.',
      ]);
      expect(sceneToText(scene)).not.toContain('Hidden');
    });
  });
});
