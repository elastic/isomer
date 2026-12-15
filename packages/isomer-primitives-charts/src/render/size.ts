/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// How a chart sizes itself when nothing sizes it: Lens's chart size specs
// (`ChartSizeSpec` in Kibana's chart expressions), with every length from
// `CHARTS_THEME.chart`. A browser applies a spec as CSS; Node, which has no
// container to fill, turns it into a box at the width the surface lays out
// in, else the theme's.

import type { ChartNode } from '../primitives/resolve_chart';
import { wrappedHeight } from '../resolve';
import type { Scene, SceneSize } from '../scene';
import { sceneNotes } from '../text';
import { CHARTS_THEME } from '../theme';

/** A chart's shape outside a sized container. */
export interface ChartSizeSpec {
  /** Width to height. */
  readonly aspectRatio: { readonly x: number; readonly y: number };
  /** The least height, in pixels. */
  readonly minHeight?: number;
  /** The greatest width, in pixels. */
  readonly maxWidth?: number;
  /** A fixed height, in pixels, that a browser draws in place of `aspectRatio`. */
  readonly height?: number;
}

const { chart } = CHARTS_THEME;

const nominalSizes = new WeakSet<SceneSize>();

/** Marks `size` as laid out from a nominal width, where the container's width is the drawn one. */
export const markNominalSize = (size: SceneSize): void => {
  nominalSizes.add(size);
};

export const isNominalSize = (size: SceneSize | undefined): boolean =>
  size !== undefined && nominalSizes.has(size);

/** The size spec of a Scene's kind, for a box `width` wide; none for a kind that sizes itself, such as a table. */
export const chartSizeSpecAt = (
  scene: Scene,
  width: number
): ChartSizeSpec | undefined => {
  switch (scene.kind) {
    case 'xy':
      return scene.axes.x.scale === 'time' && scene.orientation === 'vertical'
        ? {
            aspectRatio: chart.xy.aspectRatio,
            minHeight: chart.xy.timeMinHeight,
          }
        : { aspectRatio: chart.xy.aspectRatio };
    case 'partition':
      return { aspectRatio: chart.partition.aspectRatio };
    case 'gauge':
      return chart.gauge[scene.shape];
    case 'tagCloud':
      return { aspectRatio: chart.tagCloud.aspectRatio };
    case 'heatmap':
      return { aspectRatio: chart.heatmap.aspectRatio };
    case 'legacyMetric':
      return {
        aspectRatio: chart.legacyMetric.aspectRatio,
        minHeight:
          wrappedHeight(
            scene.tiles.map(({ box }) => box),
            width
          ) +
          sceneNotes(scene).length * chart.legacyMetric.noteHeight,
      };
    case 'metric': {
      if (scene.tiles.length <= 1) {
        const { width, height } = chart.metric.single;
        return { aspectRatio: { x: width, y: height }, maxWidth: width };
      }
      const { columns, rows } = scene.layout;
      return {
        aspectRatio: { x: columns, y: rows },
        maxWidth: columns * chart.metric.tileSide,
      };
    }
    default:
      return undefined;
  }
};

/** The size spec of a Scene's kind at the theme's chart width; none for a kind that sizes itself, such as a table. */
export const chartSizeSpec = (scene: Scene): ChartSizeSpec | undefined =>
  chartSizeSpecAt(scene, chart.width);

/** A node's stated `size` as a spec at `width`, over its kind's: only an `xyChart` states one. */
export const chartSizeSpecOf = (
  node: ChartNode,
  scene: Scene,
  width: number
): ChartSizeSpec | undefined => {
  const size = node.type === 'xyChart' ? node.size : undefined;
  if (size === undefined) {
    return chartSizeSpecAt(scene, width);
  }
  return 'height' in size
    ? { aspectRatio: { x: width, y: size.height }, height: size.height }
    : { aspectRatio: { x: size.aspectRatio, y: 1 } };
};

/** The box a spec takes at `width`. */
export const chartSize = (
  { aspectRatio, minHeight = 0, maxWidth = Infinity, height }: ChartSizeSpec,
  width: number = chart.width
): SceneSize => {
  const fitted = Math.min(width, maxWidth);
  if (height !== undefined) {
    return { width: fitted, height };
  }
  return {
    width: fitted,
    height: Math.max(
      Math.round((fitted * aspectRatio.y) / aspectRatio.x),
      minHeight
    ),
  };
};

/** A spec as the values of the `chartsScene` size vars, for the box a browser draws the chart in. */
export const chartSizeVars = ({
  aspectRatio,
  minHeight,
  maxWidth,
  height,
}: ChartSizeSpec) => ({
  aspectRatio:
    height === undefined ? `${aspectRatio.x} / ${aspectRatio.y}` : 'auto',
  ...(height === undefined ? {} : { height: `${height}px` }),
  ...(minHeight === undefined ? {} : { minHeight: `${minHeight}px` }),
  ...(maxWidth === undefined ? {} : { maxWidth: `${maxWidth}px` }),
});
