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

import { dateFormat, numberFormat } from '../format';
import type { PartitionScene } from '../primitives/partition_chart/scene';
import type {
  SceneAxis,
  XyScene,
  XySeries,
} from '../primitives/xy_chart/scene';
import type { XyChartNode } from '../primitives/xy_chart/schema';
import type { Scene } from '../scene';

import { sceneEvents, sceneMarkdownParts, sceneToMarkdown } from './scene_text';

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

// Empty where the engine names no such unit, as older ones name no `microsecond` or `nanosecond`.
const unitName = (
  unit: string,
  unitDisplay: 'short' | 'long',
  locale: string
): string => {
  try {
    return numberFormat(locale, { style: 'unit', unit, unitDisplay })
      .formatToParts(2)
      .flatMap(({ type, value }) => (type === 'unit' ? [value] : []))
      .join('');
  } catch (error) {
    if (error instanceof RangeError) {
      return '';
    }
    throw error;
  }
};

/** The unit of the values Slack draws on `axis`, which it draws unformatted. */
const unitOf = ({ format }: SceneAxis, locale: string): string | undefined => {
  switch (format.kind) {
    case 'percent':
      return '%';
    case 'bytes':
      return unitName('byte', 'long', locale) || undefined;
    case 'bits':
      return unitName('bit', 'long', locale) || undefined;
    case 'duration':
      // `Intl` names no picosecond.
      return format.input === 'picoseconds'
        ? undefined
        : unitName(format.input.slice(0, -1), 'short', locale) || undefined;
    case 'number':
      return format.suffix?.trim() || undefined;
    default:
      return undefined;
  }
};

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The axis title with its unit in parentheses, unless the title already names it or would pass Slack's limit; the unit alone with no title. */
const withUnit = (axis: SceneAxis, locale: string): string | undefined => {
  const { title } = axis;
  const unit = unitOf(axis, locale);
  if (!unit) {
    return title;
  }
  if (!title) {
    return unit;
  }
  const named = new RegExp(
    `(^|[^\\p{L}])${escapeRegExp(unit)}($|[^\\p{L}])`,
    'iu'
  ).test(title);
  const labelled = `${title} (${unit})`;
  return named || labelled.length > SLACK_LIMITS.dataVisualizationAxisLabelChars
    ? title
    : labelled;
};

const DATE_FIELDS = [
  'year',
  'month',
  'day',
  'hour',
  'minute',
  'second',
] as const;

const TIME = { hour: '2-digit', minute: '2-digit' } as const;
const SECONDS = { ...TIME, second: '2-digit' } as const;
const DAY = { month: 'short', day: 'numeric' } as const;
const DATE = { year: 'numeric', ...DAY } as const;

// Shortest first. Each field a rung leaves out must be the same at every category.
const LABEL_RUNGS: readonly Intl.DateTimeFormatOptions[] = [
  TIME,
  SECONDS,
  DAY,
  { ...DAY, ...TIME },
  { ...DAY, ...SECONDS },
  DATE,
  { ...DATE, ...TIME },
  { ...DATE, ...SECONDS },
];

const fits = (labels: readonly string[]): boolean =>
  labels.every(
    ({ length }) => length <= SLACK_LIMITS.dataVisualizationLabelChars
  ) && new Set(labels).size === labels.length;

/** On a time axis whose labels do not fit Slack, the fewest date and time fields that tell every category apart, with the format's time zone name. */
const categoryLabels = ({
  axes: { x },
  categories,
  locale,
}: XyScene): string[] => {
  const labels = categories.map(({ label }) => label);
  if (x.scale !== 'time' || fits(labels)) {
    return labels;
  }
  const { timeZone } = x;
  const epochs = categories.map((category) => Number(category.x));
  const fields = dateFormat('en', {
    ...DATE,
    ...SECONDS,
    month: '2-digit',
    hourCycle: 'h23',
    timeZone,
  });
  const parts = epochs.map((epoch) =>
    Object.fromEntries(
      fields.formatToParts(epoch).map(({ type, value }) => [type, value])
    )
  );
  const { hour12, timeZoneName } = x.format.kind === 'date' ? x.format : {};
  for (const rung of LABEL_RUNGS) {
    const ambiguous = DATE_FIELDS.some(
      (field) =>
        rung[field] === undefined &&
        parts.some((part) => part[field] !== parts[0]![field])
    );
    if (ambiguous) {
      continue;
    }
    const format = dateFormat(locale, {
      ...rung,
      hour12,
      timeZone,
      ...(timeZoneName ? { timeZoneName } : {}),
    });
    const short = epochs.map((epoch) => format.format(epoch));
    if (fits(short)) {
      return short;
    }
  }
  return labels;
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

/** `values` with missing ones filled as Elastic Charts' `fit` fills them. */
const fitted = (
  values: readonly (number | undefined)[],
  { kind, extend }: XySeries['fitting']
): (number | undefined)[] => {
  if (kind === 'none' || kind === 'zero') {
    return values.map((value) => value ?? (kind === 'zero' ? 0 : undefined));
  }
  const befores: (number | undefined)[] = [];
  values.forEach((value, index) => {
    befores[index] = value === undefined ? befores[index - 1] : index;
  });
  const afters: (number | undefined)[] = [];
  for (let index = values.length - 1; index >= 0; index--) {
    afters[index] = values[index] === undefined ? afters[index + 1] : index;
  }
  return values.map((value, index) => {
    if (value !== undefined) {
      return value;
    }
    const before = befores[index];
    const after = afters[index];
    const previous = before === undefined ? undefined : values[before];
    const next = after === undefined ? undefined : values[after];
    if (kind === 'carry' && previous !== undefined) {
      return previous;
    }
    if (kind === 'lookahead' && next !== undefined) {
      return next;
    }
    if (previous !== undefined && next !== undefined) {
      const fromBefore = index - before!;
      const toAfter = after! - index;
      switch (kind) {
        case 'average':
          return (previous + next) / 2;
        case 'nearest':
          return fromBefore > toAfter ? next : previous;
        case 'linear':
          return (
            previous + ((next - previous) * fromBefore) / (fromBefore + toAfter)
          );
      }
    }
    if (kind === 'nearest' || extend === 'nearest') {
      return previous ?? next;
    }
    return extend === 'zero' ? 0 : undefined;
  });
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
