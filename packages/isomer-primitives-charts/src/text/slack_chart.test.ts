/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import {
  createPrimitiveDispatcher,
  primitiveExamples,
  type PrimitiveNode,
} from '@elastic/isomer-sdk';
import { renderSlackEnvelope } from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../pack';
import { resolveChart } from '../primitives/resolve_chart';
import type { XyScene } from '../primitives/xy_chart/scene';

import { sceneToSlackChart } from './slack_chart';

const runtime = createIsomerRuntime({ packs: [chartsPack] });

const example = (type: string, name: string): PrimitiveNode => {
  const definition = chartsPack.primitives.find(
    (entry) => entry.type === type
  )!;
  return primitiveExamples(definition).find((entry) => entry.name === name)!
    .node;
};

const slackOf = (node: PrimitiveNode, dataVisualizations = true) =>
  JSON.parse(
    JSON.stringify(
      runtime.surfaces.slack.render(
        { type: 'view', body: [node] },
        { heading: false, dataVisualizations }
      ).blocks
    )
  ) as { type: string }[];

const charts = (node: PrimitiveNode) =>
  slackOf(node).filter(({ type }) => type === 'data_visualization');

const hours = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00'];

describe('charts Slack draws itself', () => {
  it('draws a line over time as a line chart of its values', () => {
    const values = [120, 98, 143, 210, 187, 164];
    expect(charts(example('xyChart', 'Time series line'))).toEqual([
      {
        type: 'data_visualization',
        title: 'Requests over time',
        chart: {
          type: 'line',
          series: [
            {
              name: 'Count of records',
              data: hours.map((label, index) => ({
                label,
                value: values[index],
              })),
            },
          ],
          axis_config: { categories: hours },
        },
      },
    ]);
  });

  it('draws a pie as its slices', () => {
    expect(charts(example('partitionChart', 'Pie'))).toEqual([
      {
        type: 'data_visualization',
        title: 'Requests by response code',
        chart: {
          type: 'pie',
          segments: [
            { label: '200', value: 8412 },
            { label: '404', value: 1204 },
            { label: '301', value: 655 },
            { label: '500', value: 382 },
          ],
        },
      },
    ]);
  });

  it('keeps the summary sentence beside the chart', () => {
    expect(
      JSON.stringify(slackOf(example('xyChart', 'Time series line')))
    ).toContain(
      'Requests over time: Count of records by @timestamp per hour, from 98 to 210.'
    );
  });
});

const withPictures = (body: PrimitiveNode[]) => {
  const { blocks, assets } = runtime.surfaces.slack.render(
    { type: 'view', body },
    { heading: false, collectAssets: true, dataVisualizations: true }
  );
  return {
    types: (JSON.parse(JSON.stringify(blocks)) as { type: string }[]).map(
      ({ type }) => type
    ),
    assets: assets.map(({ node }) => node.type),
  };
};

describe('charts Slack draws itself, when the host also uploads pictures', () => {
  it('draws a chart Slack can draw natively, and uploads nothing', () => {
    const { types, assets } = withPictures([
      example('xyChart', 'Time series line'),
    ]);
    expect(types).toContain('data_visualization');
    expect(types).not.toContain('image');
    expect(assets).toEqual([]);
  });

  it('uploads the picture of a chart Slack cannot draw', () => {
    const { types, assets } = withPictures([
      example('xyChart', 'Stacked bars with Other and missing buckets'),
    ]);
    expect(types).toEqual(['image']);
    expect(assets).toEqual(['xyChart']);
  });

  it('uploads the picture of a native chart the message has no room for', () => {
    const node = example('xyChart', 'Time series line');
    const { types, assets } = withPictures([node, node, node]);
    expect(types.filter((type) => type === 'data_visualization')).toHaveLength(
      2
    );
    expect(types.filter((type) => type === 'image')).toHaveLength(1);
    expect(types).not.toContain('table');
    expect(assets).toEqual(['xyChart']);
  });

  it('uploads the picture of a chart nested in a grid', () => {
    const { types, assets } = withPictures([
      {
        type: 'grid',
        panels: [
          {
            x: 0,
            y: 0,
            w: 24,
            h: 8,
            node: example('xyChart', 'Time series line'),
          },
        ],
      } as PrimitiveNode,
    ]);
    expect(JSON.stringify(types)).not.toContain('data_visualization');
    expect(assets).toEqual(['xyChart']);
  });
});

// The pack's definitions without their `slack` renderers, so the dispatcher's own Markdown fallback draws every chart.
const withoutSlack = chartsPack.primitives.map(
  ({ renderers: { slack: _slack, ...renderers }, ...definition }) => ({
    ...definition,
    renderers,
  })
);

const withoutSlackRenderer = (node: PrimitiveNode) =>
  JSON.parse(
    JSON.stringify(
      renderSlackEnvelope(
        { type: 'view', body: [node] },
        createPrimitiveDispatcher(withoutSlack),
        { heading: false }
      ).blocks
    )
  ) as unknown;

describe('charts Slack cannot draw', () => {
  it.each(
    chartsPack.primitives
      .filter(({ type }) => type === 'xyChart' || type === 'partitionChart')
      .flatMap((definition) =>
        primitiveExamples(definition).map(({ name, node }) => ({
          type: definition.type,
          name,
          node,
        }))
      )
  )(
    'without dataVisualizations, $type: $name is its Markdown, exactly as without a slack renderer',
    ({ node }) => {
      expect(slackOf(node, false)).toEqual(withoutSlackRenderer(node));
    }
  );

  it.each([
    ['xyChart', 'Stacked bars with Other and missing buckets'],
    ['xyChart', 'Horizontal bars'],
    ['xyChart', 'Percentage areas'],
    ['xyChart', 'Two y axes'],
    ['xyChart', 'Reference lines and annotations'],
    ['xyChart', 'Gaps and fitting'],
    ['xyChart', 'Long labels and legend statistics'],
    ['xyChart', 'Time axis by the day'],
    ['xyChart', 'No rows'],
    ['partitionChart', 'Nested pie with values'],
    ['partitionChart', 'Treemap'],
    ['partitionChart', 'Huge, tiny and zero slices'],
    ['partitionChart', 'Negative values'],
    ['partitionChart', 'No rows'],
  ])(
    '%s: %s is its Markdown, exactly as without a slack renderer',
    (type, name) => {
      const node = example(type, name);
      expect(slackOf(node)).toEqual(withoutSlackRenderer(node));
      expect(charts(node)).toEqual([]);
    }
  );

  it('leaves out a series the legend hides, and draws none when all are hidden', () => {
    const scene = resolveChart(
      example('xyChart', 'Time series line') as Parameters<
        typeof resolveChart
      >[0],
      { scheme: 'light' }
    ) as XyScene;
    const [layer] = scene.layers;
    if (layer?.kind !== 'series') {
      throw new Error('expected a series layer');
    }
    const other = {
      ...layer,
      series: { ...layer.series, key: 'other', label: 'Other' },
    };
    const [item] = scene.legend.items;
    const withHidden: XyScene = {
      ...scene,
      layers: [layer, other],
      legend: {
        ...scene.legend,
        items: [
          item!,
          { ...item!, key: 'other', label: 'Other', hidden: true },
        ],
      },
    };
    const chart = sceneToSlackChart(withHidden)?.chart;
    expect(
      chart?.type === 'line' && chart.series.map(({ name }) => name)
    ).toEqual(['Count of records']);
    expect(
      sceneToSlackChart({
        ...withHidden,
        legend: {
          ...withHidden.legend,
          items: withHidden.legend.items.map((entry) => ({
            ...entry,
            hidden: true,
          })),
        },
      })
    ).toBeUndefined();
  });

  it('draws the third chart of a message as its table', () => {
    const node = example('xyChart', 'Time series line');
    const blocks = JSON.parse(
      JSON.stringify(
        runtime.surfaces.slack.render(
          { type: 'view', body: [node, node, node] },
          { heading: false, dataVisualizations: true }
        ).blocks
      )
    ) as { type: string }[];
    expect(
      blocks.filter(({ type }) => type === 'data_visualization')
    ).toHaveLength(2);
    expect(blocks.filter(({ type }) => type === 'table')).toHaveLength(1);
  });

  it('draws a lone series stacked as a percentage as its table', () => {
    const scene = resolveChart(
      example('xyChart', 'Time series line') as Parameters<
        typeof resolveChart
      >[0],
      { scheme: 'light' }
    ) as XyScene;
    const stacked: XyScene = {
      ...scene,
      layers: scene.layers.map((layer) =>
        layer.kind === 'series'
          ? {
              ...layer,
              series: {
                ...layer.series,
                stack: { group: 'y', mode: 'percentage' },
              },
            }
          : layer
      ),
    };
    expect(sceneToSlackChart(scene)).toBeDefined();
    expect(sceneToSlackChart(stacked)).toBeUndefined();
  });
});
