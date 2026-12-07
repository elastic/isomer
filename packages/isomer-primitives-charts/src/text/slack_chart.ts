/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  markdownContentToEnvelopeBlocks,
  type SlackBlock,
  type SlackDataVisualizationBlock,
  type SlackDataVisualizationChart,
  type SlackDataVisualizationDatum,
  slackWithFallback,
} from '@elastic/isomer-sdk/slack';

import type { PartitionScene } from '../primitives/partition_chart/scene';
import type { XyScene, XySeries } from '../primitives/xy_chart/scene';
import type { Scene } from '../scene';

import { sceneMarkdownParts, sceneToMarkdown } from './scene_text';

// Annotations and reference lines are left out: the chart's sentences state them.
const xyChart = (scene: XyScene): SlackDataVisualizationChart | undefined => {
  const { axes, categories, layers, legend, orientation } = scene;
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
  const data: SlackDataVisualizationDatum[][] = [];
  for (const entry of series) {
    const values = valuesAt(entry, scene);
    if (!values) {
      return undefined;
    }
    data.push(values);
  }
  return {
    type: mark,
    series: series.map(({ label }, index) => ({
      name: label,
      data: data[index]!,
    })),
    axis_config: {
      categories: categories.map(({ label }) => label),
      ...(axes.x.title ? { x_label: axes.x.title } : {}),
      ...(axes.y?.title ? { y_label: axes.y.title } : {}),
    },
  };
};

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

// One point per category, or none when a category has no value or more than one: Slack draws no gaps.
const valuesAt = (
  { marks }: XySeries,
  { categories }: XyScene
): SlackDataVisualizationDatum[] | undefined => {
  // A series sparser or denser than the categories cannot have exactly one value at each.
  if (marks.length !== categories.length) {
    return undefined;
  }
  const byX = new Map(marks.map(({ x, y }) => [x, y]));
  if (byX.size !== marks.length) {
    return undefined;
  }
  const points = categories.map(({ x, label }) => ({
    label,
    value: byX.get(x),
  }));
  return points.every(
    (point): point is SlackDataVisualizationDatum =>
      typeof point.value === 'number'
  )
    ? points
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
  scene: Scene
): SlackDataVisualizationBlock | undefined => {
  if (!scene.title) {
    return undefined;
  }
  const chart =
    scene.kind === 'xy'
      ? xyChart(scene)
      : scene.kind === 'partition'
        ? pieChart(scene)
        : undefined;
  return chart && { type: 'data_visualization', title: scene.title, chart };
};

/**
 * A chart Scene on Slack: its sentences, then the chart Slack draws, carrying
 * its table as the fallback, then its link; or its Markdown as Block Kit when
 * Slack cannot draw it.
 */
export const chartSceneToSlack = (
  scene: Scene,
  baseUrl?: string
): SlackBlock[] => {
  const options = baseUrl === undefined ? {} : { baseUrl };
  const chart = sceneToSlackChart(scene);
  if (!chart) {
    return markdownContentToEnvelopeBlocks(sceneToMarkdown(scene), options);
  }
  const { sentences, table, link } = sceneMarkdownParts(scene);
  return [
    ...markdownContentToEnvelopeBlocks(sentences, options),
    slackWithFallback(chart, markdownContentToEnvelopeBlocks(table, options)),
    ...markdownContentToEnvelopeBlocks(link, options),
  ];
};
