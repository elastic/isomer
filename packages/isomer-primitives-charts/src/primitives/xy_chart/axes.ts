/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_FORMATS } from '../../format';
import { LABEL_ROTATION } from '../../resolve';
import { bucketWidth } from '../../scene';
import type { PortableFormat } from '../../schema';

import type { XyContext, YAxisId, YEntry } from './resolve';
import type {
  SceneAxis,
  SceneDomain,
  SceneReferenceLine,
  XySeries,
} from './scene';
import type { XyChartNode } from './schema';

// Elastic Charts' coarsest time raster, of which an axis draws at most 50 (`MAX_TIME_TICK_COUNT`).
const DECADE = 10 * 365.25 * 86_400_000;
// Elastic Charts lets a bucket run this much wider than a raster's interval, so calendar decades fit.
const WIDTH_FUDGE = 1.05;

/**
 * Whether Elastic Charts' time rasters can label an axis over these ascending
 * x times: its bucket is known and within a decade, and it spans no more than
 * 50 decades, one bucket past the last x where bars fill buckets.
 */
const rastersFit = (
  xs: readonly number[],
  stated: number | undefined,
  domain: NonNullable<NonNullable<XyChartNode['axes']>['x']>['domain'],
  fillsBuckets: boolean
): boolean => {
  const bucket = bucketWidth(xs, stated);
  if (
    xs.length === 0 ||
    bucket === undefined ||
    bucket / WIDTH_FUDGE > DECADE
  ) {
    return false;
  }
  const custom =
    domain?.kind === 'custom' && domain.min <= domain.max ? domain : undefined;
  const max = (custom?.max ?? xs.at(-1)!) + (fillsBuckets ? bucket : 0);
  return max - (custom?.min ?? xs[0]!) <= 50 * DECADE;
};

const percentageAxis = (yEntries: readonly YEntry[], axis: YAxisId) => {
  const onAxis = yEntries.filter((entry) => entry.axis === axis);
  return (
    onAxis.length > 0 &&
    onAxis.every(({ layer }) => layer.stack === 'percentage')
  );
};

type YDomain = NonNullable<
  NonNullable<NonNullable<XyChartNode['axes']>['y']>['domain']
>;

/** A y axis's domain as intent. A `custom` domain with one bound is the data's, extended to zero except on a log axis, with that end fixed and the domain unrounded. */
const yDomainOf = (
  domain: YDomain,
  {
    scale,
    rounding,
    fromZero,
  }: { scale: 'linear' | 'log' | 'sqrt'; rounding: boolean; fromZero: boolean }
): SceneDomain => {
  if (domain.kind !== 'custom') {
    return { kind: 'data', includeZero: scale !== 'log' && fromZero, rounding };
  }
  const { min, max } = domain;
  return min !== undefined && max !== undefined
    ? { kind: 'custom', min, max }
    : {
        kind: 'data',
        includeZero: scale !== 'log',
        rounding: false,
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max }),
      };
};

export const yFormatOf = (
  { resolution, yEntries }: XyContext,
  axis: YAxisId
): PortableFormat => {
  const first = yEntries.find((entry) => entry.axis === axis);
  return percentageAxis(yEntries, axis)
    ? DEFAULT_FORMATS.percent
    : first
      ? resolution.format(first.column)
      : DEFAULT_FORMATS.number;
};

export const yAxisOf = (
  context: XyContext,
  id: YAxisId,
  referenceLines: readonly SceneReferenceLine[]
): SceneAxis | undefined => {
  const { node, horizontal, yEntries } = context;
  const onAxis = yEntries.filter((entry) => entry.axis === id);
  // Reference lines keep their axis even when no series is on it.
  if (onAxis.length === 0 && !referenceLines.some((line) => line.axis === id)) {
    return undefined;
  }
  const config = node.axes?.[id];
  const scale = config?.scale ?? 'linear';
  const domain = config?.domain ?? { kind: 'full' as const };
  return {
    id,
    position: horizontal
      ? id === 'y'
        ? 'bottom'
        : 'top'
      : id === 'y'
        ? 'left'
        : 'right',
    scale,
    format: yFormatOf(context, id),
    ...(config?.tickFormat === undefined
      ? {}
      : { tickFormat: config.tickFormat }),
    domain: yDomainOf(domain, {
      scale,
      rounding: config?.rounding ?? true,
      fromZero:
        percentageAxis(yEntries, id) ||
        (domain.kind === 'full' &&
          onAxis.some(
            ({ layer }) => layer.mark === 'bar' || layer.mark === 'area'
          )),
    }),
    ...(config?.title === undefined ? {} : { title: config.title }),
    showTicks: config?.ticks ?? true,
    showGrid: config?.grid ?? true,
    labelRotation: LABEL_ROTATION[config?.labelOrientation ?? 'horizontal'],
  };
};

export const xAxisOf = (
  { node, resolution, horizontal, x }: XyContext,
  series: readonly XySeries[],
  numericXs: readonly number[]
): SceneAxis => {
  const xConfig = node.axes?.x;
  // Bars fill buckets where the engine draws them in histogram mode: stacked, or the only bar series.
  const bars = series.filter(({ mark }) => mark === 'bar');
  const twoRows =
    x.scale === 'time' &&
    !horizontal &&
    rastersFit(
      numericXs,
      x.interval,
      xConfig?.domain,
      bars.some(({ stack }) => stack !== undefined || bars.length <= 1)
    );
  return {
    id: 'x',
    position: horizontal ? 'left' : 'bottom',
    scale: x.scale,
    format: x.format,
    ...(x.scale === 'time'
      ? {
          timeZone:
            x.format.kind === 'date'
              ? (x.format.timeZone ?? resolution.timeZone)
              : resolution.timeZone,
        }
      : {}),
    ...(x.scale === 'ordinal'
      ? {}
      : {
          domain:
            xConfig?.domain?.kind === 'custom'
              ? {
                  kind: 'custom' as const,
                  min: xConfig.domain.min,
                  max: xConfig.domain.max,
                }
              : {
                  kind: 'data' as const,
                  includeZero: false,
                  rounding: xConfig?.rounding ?? true,
                },
        }),
    ...(x.interval === undefined ? {} : { interval: x.interval }),
    ...(xConfig?.title === undefined ? {} : { title: xConfig.title }),
    showTicks: xConfig?.ticks ?? true,
    showGrid: xConfig?.grid ?? true,
    // Lens's two-row time axis takes no `labelsOrientation`.
    labelRotation: twoRows
      ? 0
      : LABEL_ROTATION[xConfig?.labelOrientation ?? 'horizontal'],
    ...(twoRows ? { twoRows: true as const } : {}),
  };
};
