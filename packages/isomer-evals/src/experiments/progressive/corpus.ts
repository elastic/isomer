/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { chartsFrame, chartsPack } from '@elastic/isomer-primitives-charts';
import {
  dataTableExamples,
  gaugeExamples,
  gridExamples,
  heatmapExamples,
  legacyMetricExamples,
  metricExamples,
  partitionChartExamples,
  tagCloudExamples,
  unsupportedExamples,
  xyChartExamples,
} from '@elastic/isomer-primitives-charts/schema';
import { slideDeckFrame, slidesPack } from '@elastic/isomer-primitives-slides';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';

import { replayAnswer } from './replay';

// Not `import.meta.url`, which a jsdom test does not give as a file URL.
export const answersDir = `${join(import.meta.dirname, '../../../corpus/slides/answers')}/`;

export const slides = createIsomerRuntime({
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
});
export const charts = createIsomerRuntime({
  packs: [chartsPack],
  frames: { charts: chartsFrame },
});

export const fenced = (composition: Composition) =>
  `\`\`\`json\n${JSON.stringify(composition, null, 2)}\n\`\`\`\n`;

export const slideAnswers = readdirSync(answersDir)
  .filter((name) => name.endsWith('.txt'))
  .sort()
  .map((name) => [name, readFileSync(`${answersDir}${name}`, 'utf8')] as const);

const singleExamples = [
  dataTableExamples,
  gaugeExamples,
  heatmapExamples,
  legacyMetricExamples,
  metricExamples,
  partitionChartExamples,
  tagCloudExamples,
  unsupportedExamples,
  xyChartExamples,
].flatMap((examples) =>
  examples.map(({ name, node }) => ({ name, node: node }))
);

interface GridPanel {
  title?: string;
  node: PrimitiveNode;
}

// Synthetic: the grid examples' panels written as a flat body, which is how a
// multi-chart answer looks when it does not use `grid`.
export const flattenedGrids = gridExamples.map(({ name, node }) => ({
  name: `flattened: ${name}`,
  composition: {
    type: 'view',
    title: (node as { title?: string }).title ?? name,
    body: ((node as { panels: GridPanel[] }).panels ?? []).map(
      (panel) => panel.node
    ),
  } satisfies Composition,
}));

// Synthetic: the first example of each chart primitive, in one body.
export const sampler = {
  name: 'one of each chart primitive',
  composition: {
    type: 'view',
    title: 'One of each',
    body: [
      dataTableExamples,
      gaugeExamples,
      heatmapExamples,
      legacyMetricExamples,
      metricExamples,
      partitionChartExamples,
      tagCloudExamples,
      xyChartExamples,
    ].map((examples) => examples[0]!.node as PrimitiveNode),
  } satisfies Composition,
};

export const slidesOptions = {
  runtime: slides,
  containers: { slideFrame: 'body' },
  wholeCheck: (value: unknown) =>
    slideDeckFrame.validateBody!((value as Composition).body),
};
export const chartsOptions = {
  runtime: charts,
  containers: { grid: 'panels' },
  wholeCheck: () => [],
};

export const slideReplays = slideAnswers.map(([name, answer]) =>
  replayAnswer(name, answer, slidesOptions)
);
export const chartsMulti = [...flattenedGrids, sampler].map(
  ({ name, composition }) =>
    replayAnswer(name, fenced(composition), chartsOptions)
);
export const chartsGrids = gridExamples.map(({ name, node }) =>
  replayAnswer(
    `grid: ${name}`,
    fenced({ type: 'view', title: name, body: [node as PrimitiveNode] }),
    chartsOptions
  )
);
export const chartsSingles = singleExamples.map(({ name, node }) =>
  replayAnswer(
    name,
    fenced({ type: 'view', title: name, body: [node] }),
    chartsOptions
  )
);
