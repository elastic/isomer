/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  markdownContentToEnvelopeBlocks,
  SLACK_LIMITS,
  type SlackBlock,
  type SlackDataVisualizationBlock,
  type SlackDataVisualizationChart,
  type SlackDataVisualizationDatum,
  slackWithFallback,
} from '@elastic/isomer-sdk/slack';

import type { PartitionScene } from '../primitives/partition_chart/scene';
import type {
  SceneAxis,
  XyScene,
  XySeries,
} from '../primitives/xy_chart/scene';
import type { XyChartNode } from '../primitives/xy_chart/schema';
import type { Scene } from '../scene';

import { sceneEvents, sceneMarkdownParts, sceneToMarkdown } from './scene_text';
import { categoryLabels, withUnit } from './slack_axis_labels';
import { fitted } from './slack_fitting';

/** An `xyChart`'s `slack` options. */
export type SlackChartOptions = NonNullable<XyChartNode['slack']>;

// Annotations and reference lines are left out: the chart's sentences or caption state them.
const xyChart = (
  scene: XyScene,
  { thin }: SlackChartOptions
): SlackDataVisualizationChart | undefined => {
  const { axes, layers, legend, orientation } = scene;
  const hidden = new Set(
    legend.items.flatMap(({ key, hidden }) => (hidden ? [key] : []))
  );
  const series = layers.flatMap((layer) =>
    layer.kind === 'series' && !hidden.has(layer.series.key)
      ? [layer.series]
      : []
  );
  const marks = new Set(series.map(({ mark }) => mark));
  const [mark] = marks;
  if (
    scene.empty ||
    // Slack draws vertical charts of one mark on one linear axis, with no stacking.
    orientation !== 'vertical' ||
    marks.size !== 1 ||
    mark === undefined ||
    series.some(({ axis }) => axis !== 'y') ||
    series.some(
      ({ stack }) =>
        stack?.mode === 'percentage' ||
        (stack !== undefined && series.length > 1)
    ) ||
    (axes.y !== undefined && axes.y.scale !== 'linear') ||
    // Slack joins points with straight lines, so a held value would read as a ramp.
    (mark !== 'bar' &&
      series.some(({ interpolation }) => interpolation === 'stepped')) ||
    !evenlySpaced(scene)
  ) {
    return undefined;
  }
  const { length } = scene.categories;
  // Counted back from the last, so the latest category is always kept; an ordinal axis has no samples to drop.
  const step =
    thin && axes.x.scale !== 'ordinal'
      ? Math.ceil(length / SLACK_LIMITS.dataVisualizationPoints)
      : 1;
  const kept = (_: unknown, index: number) => (length - 1 - index) % step === 0;
  const labels = categoryLabels({
    ...scene,
    categories: scene.categories.filter(kept),
  });
  const scale = percentScale(axes.y);
  const data: SlackDataVisualizationDatum[][] = [];
  for (const entry of series) {
    const values = valuesAt(entry, scene);
    // Elastic Charts fits lines and areas, never bars.
    const shown = (
      values && (mark === 'bar' ? values : fitted(values, entry.fitting))
    )?.filter(kept);
    if (!shown?.every((value) => value !== undefined)) {
      return undefined;
    }
    data.push(
      shown.map((value, index) => ({
        label: labels[index]!,
        value: scale(value),
      }))
    );
  }
  const yLabel = axes.y && withUnit(axes.y, scene.locale);
  return {
    type: mark,
    series: series.map(({ label }, index) => ({
      name: label,
      data: data[index]!,
    })),
    axis_config: {
      categories: labels,
      ...(axes.x.title ? { x_label: axes.x.title } : {}),
      ...(yLabel ? { y_label: yLabel } : {}),
    },
  };
};

// A fractional percent's 0.12 is 12%.
const percentScale = (
  axis: SceneAxis | undefined
): ((value: number) => number) =>
  axis?.format.kind === 'percent' && axis.format.fractional !== false
    ? (value) => Number((value * 100).toPrecision(15))
    : (value) => value;

const SPACING_TOLERANCE = 1e-9;

/**
 * Whether Slack's evenly spaced categories keep the x distances: always on an
 * ordinal axis; on a continuous one, when each step between categories is the
 * axis's `interval`, or else the first step.
 */
const evenlySpaced = ({ axes, categories }: XyScene): boolean => {
  if (axes.x.scale === 'ordinal') {
    return true;
  }
  const xs = categories.map(({ x }) => Number(x));
  const step = axes.x.interval ?? xs[1]! - xs[0]!;
  return xs.every(
    (x, index) =>
      index === 0 ||
      Math.abs(x - xs[index - 1]! - step) <= SPACING_TOLERANCE * Math.abs(step)
  );
};

// Each category's value, missing where the series has none; none at all when it has two at one category.
const valuesAt = (
  { marks }: XySeries,
  { categories }: XyScene
): (number | undefined)[] | undefined => {
  const byX = new Map(marks.map(({ x, y }) => [x, y ?? undefined]));
  return byX.size === marks.length
    ? categories.map(({ x }) => byX.get(x))
    : undefined;
};

const pieChart = (
  scene: PartitionScene
): SlackDataVisualizationChart | undefined => {
  const { layers, nodes, shape } = scene;
  return !scene.empty &&
    (shape === 'pie' || shape === 'donut') &&
    layers.length === 1
    ? {
        type: 'pie',
        segments: nodes.map(({ label, value }) => ({ label, value })),
      }
    : undefined;
};

/** The Slack-drawn chart for `scene`, when Slack can draw what it shows. */
export const sceneToSlackChart = (
  scene: Scene,
  options: SlackChartOptions = {}
): SlackDataVisualizationBlock | undefined => {
  if (!scene.title) {
    return undefined;
  }
  const chart =
    scene.kind === 'xy'
      ? xyChart(scene, options)
      : scene.kind === 'partition'
        ? pieChart(scene)
        : undefined;
  return chart && { type: 'data_visualization', title: scene.title, chart };
};

/** A chart Scene on Slack: the chart Slack draws among its sentences, events and link, or its Markdown when Slack cannot draw it. */
export const chartSceneToSlack = (
  scene: Scene,
  baseUrl?: string,
  slack: SlackChartOptions = {}
): SlackBlock[] => {
  const options = baseUrl === undefined ? {} : { baseUrl };
  const chart = sceneToSlackChart(scene, slack);
  if (!chart) {
    return markdownContentToEnvelopeBlocks(sceneToMarkdown(scene), options);
  }
  const { sentences, events, table, link } = sceneMarkdownParts(scene);
  const stated = slack.annotations === 'below' ? sceneEvents(scene) : [];
  // A sentence past a context element's limit stays above the chart, where Markdown splits it.
  const caption = stated.every(
    ({ length }) => length <= SLACK_LIMITS.contextElementChars
  )
    ? stated
    : [];
  return [
    ...markdownContentToEnvelopeBlocks(
      caption.length > 0 ? sentences : [sentences, events],
      options
    ),
    slackWithFallback(chart, markdownContentToEnvelopeBlocks(table, options)),
    ...(caption.length > 0
      ? [
          {
            type: 'context' as const,
            elements: caption.map((text) => ({
              type: 'plain_text' as const,
              text,
            })),
          },
        ]
      : []),
    ...markdownContentToEnvelopeBlocks(link, options),
  ];
};
