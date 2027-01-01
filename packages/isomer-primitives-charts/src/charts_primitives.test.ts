/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import type { ExampleNode, PackNode } from '@elastic/isomer-sdk';
import { buildJsxShim } from '@elastic/isomer-sdk/author';
import { describe, expect, it } from 'vitest';

import { chartsPack, chartsPrimitives } from './pack';
import { gridExamples } from './primitives/grid';
import { xyChartExamples } from './primitives/xy_chart';

const shim = buildJsxShim(chartsPrimitives);

// The node union the pack declares is hand-written; the registry's examples
// are the nodes it defines. Tuple-wrapped so neither side distributes.
type Registered = ExampleNode<
  (typeof chartsPrimitives)[number]['examples'][number]
>;
type Declared = PackNode<typeof chartsPack>;
type Assert<T extends true> = T;
type _RegisteredAreDeclared = Assert<
  [Registered] extends [Declared] ? true : false
>;
type _DeclaredAreRegistered = Assert<
  [Declared] extends [Registered] ? true : false
>;

describe('chartsPrimitives', () => {
  it('matches the default pack', () => {
    expect(chartsPrimitives.map(({ type }) => type)).toEqual(
      chartsPack.primitives.map(({ type }) => type)
    );
  });

  it('types a component for every primitive', () => {
    const { XyChart, Metric, DataTable, PartitionChart, Heatmap, Gauge } = shim;
    const { TagCloud, LegacyMetric, Grid, Unsupported } = shim;
    expect([
      XyChart,
      Metric,
      DataTable,
      PartitionChart,
      Heatmap,
      Gauge,
      TagCloud,
      LegacyMetric,
      Grid,
      Unsupported,
    ]).toHaveLength(10);
  });

  it('rejects wrong props on <XyChart> and <Grid>', () => {
    // @ts-expect-error `mark` is not a valid `xyChart` prop value.
    expect(shim.XyChart({ mark: 'nonsense' })).toBeDefined();
    // @ts-expect-error `panels` must be an array of positioned panels.
    expect(shim.Grid({ panels: 'bad' })).toBeDefined();
    expect(shim.Grid({ panels: [] })).toBeDefined();
    const [{ node: board }] = gridExamples as [(typeof gridExamples)[number]];
    expect(board.panels.length).toBeGreaterThan(0);
    expect(shim.Grid({ panels: board.panels })).toBeDefined();
  });

  it('authors a chart as an element', () => {
    const [{ node }] = xyChartExamples as [(typeof xyChartExamples)[number]];
    const { type: _type, ...props } = node;
    const { Composition, XyChart, toComposition } = shim;
    const { body } = toComposition(
      createElement(Composition, null, createElement(XyChart, props))
    );
    expect(body).toEqual([node]);
  });

  describe('<Grid.Panel>', () => {
    const [{ node: chart }] = xyChartExamples as [
      (typeof xyChartExamples)[number],
    ];
    const { type: _type, ...chartProps } = chart;
    const { Composition, Grid, XyChart, toComposition } = shim;
    const place = { x: 0, y: 0, w: 24, h: 8 };
    const author = (grid: ReturnType<typeof createElement>) =>
      toComposition(createElement(Composition, null, grid)).body;

    it('takes a chart element as its node, in panels and sections', () => {
      expect(
        author(
          createElement(
            Grid,
            null,
            createElement(
              Grid.Panel,
              { ...place, title: 'Latency' },
              createElement(XyChart, chartProps)
            ),
            createElement(
              Grid.Section,
              { title: 'More', y: 8 },
              createElement(
                Grid.Panel,
                place,
                createElement(XyChart, chartProps)
              )
            )
          )
        )
      ).toEqual([
        {
          type: 'grid',
          panels: [{ ...place, title: 'Latency', node: chart }],
          sections: [
            { title: 'More', y: 8, panels: [{ ...place, node: chart }] },
          ],
        },
      ]);
    });

    it('empties the panel lists that sections-only and empty sections leave', () => {
      expect(
        author(
          createElement(
            Grid,
            null,
            createElement(
              Grid.Section,
              { title: 'Errors', y: 0 },
              createElement(
                Grid.Panel,
                place,
                createElement(XyChart, chartProps)
              )
            ),
            createElement(Grid.Section, { title: 'Empty', y: 8 })
          )
        )
      ).toEqual([
        {
          type: 'grid',
          panels: [],
          sections: [
            { title: 'Errors', y: 0, panels: [{ ...place, node: chart }] },
            { title: 'Empty', y: 8, panels: [] },
          ],
        },
      ]);
    });

    it('takes its node as a prop', () => {
      expect(
        author(
          createElement(
            Grid,
            null,
            createElement(Grid.Panel, { ...place, node: chart })
          )
        )
      ).toEqual([{ type: 'grid', panels: [{ ...place, node: chart }] }]);
    });

    it('rejects a panel without exactly one node', () => {
      for (const children of [
        [],
        [
          createElement(XyChart, chartProps),
          createElement(XyChart, chartProps),
        ],
      ]) {
        expect(() =>
          author(
            createElement(
              Grid,
              null,
              createElement(Grid.Panel, place, ...children)
            )
          )
        ).toThrow(
          expect.objectContaining({
            code: 'UNEXPECTED_CHILDREN',
            message: `<Grid.Panel> takes one node, not ${children.length}.`,
          })
        );
      }
    });

    it('rejects a chart directly under <Grid>', () => {
      expect(() =>
        author(createElement(Grid, null, createElement(XyChart, chartProps)))
      ).toThrow(expect.objectContaining({ code: 'UNEXPECTED_CHILDREN' }));
    });

    it('types its props', () => {
      // @ts-expect-error `w` must be a number.
      expect(Grid.Panel({ ...place, w: 'wide' })).toBeDefined();
      // @ts-expect-error `x` is required.
      expect(Grid.Panel({ y: 0, w: 1, h: 1 })).toBeDefined();
    });
  });
});
