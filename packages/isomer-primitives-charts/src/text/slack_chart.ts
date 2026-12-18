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
  XyCategory,
  XyScene,
  XySeries,
} from '../primitives/xy_chart/scene';
import type { XyChartNode } from '../primitives/xy_chart/schema';
import type { Scene, SceneColor } from '../scene';

import {
  type SceneEventText,
  sceneEventTexts,
  sceneMarkdownParts,
  sceneReferenceLines,
  sceneToMarkdown,
} from './scene_text';
import { categoryLabels, withSharedDate, withUnit } from './slack_axis_labels';
import { shortenedNote, shortLabels } from './slack_short_labels';

/** An `xyChart`'s `slack` options. */
export type SlackChartOptions = NonNullable<XyChartNode['slack']>;

/** How a missing value was filled. */
type Fill = 'zero' | 'line' | 'previous' | 'next' | 'mean' | 'nearest';

/** A series' value at one category, and how it was filled when it was missing. */
export interface FittedValue {
  readonly y: number | null;
  readonly filled?: Fill;
}

const FILLED: Record<Fill, string> = {
  zero: 'with zero',
  line: 'on a straight line between the points either side',
  previous: 'with the previous value',
  next: 'with the next value',
  mean: 'with the mean of the points either side',
  nearest: 'with the nearest value',
};

/**
 * A series' value at each category, a missing one, with no mark or a `null`
 * `y`, filled as Elastic Charts fills a line or area (its `markGaps`, then
 * `fitFunction`), and `null` where it draws a gap. A bar is never filled.
 * Each fill is the branch `fitFunction` takes, in its order.
 */
export const fittedValues = (
  { mark, marks, fitting, stack }: XySeries,
  categories: readonly XyCategory[]
): FittedValue[] => {
  const byX = new Map(marks.map(({ x, y }) => [x, y]));
  const points = categories.map(({ x }, index) => ({
    // A category position on an ordinal axis, else the x value.
    at: typeof x === 'string' ? index : x,
    y: byX.get(x) ?? null,
  }));
  // The engine draws a percentage area's missing values as zero, as Lens does.
  const kind =
    mark === 'bar'
      ? 'none'
      : stack?.mode === 'percentage'
        ? 'zero'
        : fitting.kind;
  if (kind === 'none') {
    return points.map(({ y }) => ({ y }));
  }
  if (kind === 'zero') {
    return points.map(({ y }) =>
      y === null ? { y: 0, filled: 'zero' } : { y }
    );
  }
  type Measured = { at: number; y: number };
  const fill = (
    at: number,
    previous: Measured | undefined,
    next: Measured | undefined
  ): FittedValue => {
    if (previous && kind === 'carry') {
      return { y: previous.y, filled: 'previous' };
    }
    if (next && kind === 'lookahead') {
      return { y: next.y, filled: 'next' };
    }
    if (previous && next) {
      if (kind === 'average') {
        return { y: (previous.y + next.y) / 2, filled: 'mean' };
      }
      if (kind === 'nearest') {
        const y =
          Math.abs(at - previous.at) > Math.abs(at - next.at)
            ? next.y
            : previous.y;
        return { y, filled: 'nearest' };
      }
      if (kind === 'linear') {
        const y =
          previous.y +
          ((next.y - previous.y) / (next.at - previous.at)) *
            (at - previous.at);
        return { y, filled: 'line' };
      }
    } else if (
      (previous || next) &&
      (kind === 'nearest' || fitting.extend === 'nearest')
    ) {
      return { y: (previous ?? next)!.y, filled: 'nearest' };
    }
    return fitting.extend === 'zero' ? { y: 0, filled: 'zero' } : { y: null };
  };
  // The first measured point after each point, in one backward pass.
  const nexts: (Measured | undefined)[] = [];
  let next: Measured | undefined;
  for (let index = points.length - 1; index >= 0; index--) {
    nexts[index] = next;
    const { at, y } = points[index]!;
    if (y !== null) {
      next = { at, y };
    }
  }
  let previous: Measured | undefined;
  return points.map(({ at, y }, index) => {
    if (y !== null) {
      previous = { at, y };
      return { y };
    }
    return fill(at, previous, nexts[index]);
  });
};

/** The categories a Slack chart of `series` shows: the Scene's, with its `missingCategories` on lines and areas. */
const slackXyCategories = (
  scene: XyScene,
  series: readonly XySeries[]
): XyCategory[] => {
  const { missingCategories } = scene;
  return !missingCategories || series.some(({ mark }) => mark === 'bar')
    ? [...scene.categories]
    : [...scene.categories, ...missingCategories].sort(
        (a, b) => Number(a.x) - Number(b.x)
      );
};

/**
 * The categories a Slack chart of `series` shows, and each series' value at
 * each: its {@link fittedValues}, and, on lines and areas, each of the Scene's
 * `missingCategories` on the straight line Elastic Charts draws across it,
 * between the values either side, or `null` beside a gap.
 */
export const slackXyValues = (
  scene: XyScene,
  series: readonly XySeries[]
): { categories: XyCategory[]; values: FittedValue[][] } => {
  const categories = slackXyCategories(scene, series);
  const fitted = series.map((entry) => fittedValues(entry, scene.categories));
  if (categories.length === scene.categories.length) {
    return { categories, values: fitted };
  }
  const missing = new Set<XyCategory>(scene.missingCategories);
  return {
    categories,
    values: fitted.map((values) => {
      let present = -1;
      return categories.map((category) => {
        if (!missing.has(category)) {
          present += 1;
          return values[present]!;
        }
        // Inside the first and last category, so a category lies either side.
        const before = scene.categories[present]!;
        const after = scene.categories[present + 1]!;
        const from = values[present]!.y;
        const to = values[present + 1]!.y;
        if (from === null || to === null) {
          return { y: null };
        }
        const x0 = Number(before.x);
        return {
          y:
            from +
            ((to - from) / (Number(after.x) - x0)) * (Number(category.x) - x0),
          filled: 'line',
        };
      });
    }),
  };
};

/** How many of `values` were filled, and how, as one sentence; none when no value was. */
const filledNote = (values: readonly FittedValue[]): string | undefined => {
  const counts = new Map<Fill, number>();
  for (const { filled } of values) {
    if (filled) {
      counts.set(filled, (counts.get(filled) ?? 0) + 1);
    }
  }
  const ways = (Object.keys(FILLED) as Fill[]).flatMap((fill) => {
    const count = counts.get(fill);
    return count ? [{ count, how: FILLED[fill] }] : [];
  });
  if (ways.length === 0) {
    return undefined;
  }
  const filled = ways.reduce((sum, { count }) => sum + count, 0);
  // Holds beside the chart's table too, where the envelope puts it in the chart's place.
  const missing =
    filled === 1
      ? `1 of ${values.length} points is missing; the chart fills it`
      : `${filled} of ${values.length} points are missing; the chart fills`;
  if (ways.length === 1) {
    return `${missing}${filled === 1 ? '' : ' them'} ${ways[0]!.how}.`;
  }
  const each = ways.map(({ count, how }) => `${count} ${how}`);
  return `${missing} ${each.slice(0, -1).join(', ')} and ${each.at(-1)}.`;
};

interface SlackChart {
  readonly chart: SlackDataVisualizationChart;
  /** How many values are missing, and how the chart fills them. */
  readonly note?: string;
  /** The labels the chart shortens to fit Slack, in full. */
  readonly shortened?: string;
}

/**
 * Each group of `groups`, such as the series names and the categories,
 * shortened to fit Slack, and the note naming those it shortens in full; none
 * when two labels of a group would read alike, or the note would not fit.
 */
const fittedLabels = (
  ...groups: (readonly string[])[]
): { groups: string[][]; shortened?: string } | undefined => {
  const short = groups.map(shortLabels);
  const shortened = shortenedNote(groups.flat());
  if (short.some((group) => !group) || shortened === false) {
    return undefined;
  }
  return { groups: short as string[][], ...(shortened ? { shortened } : {}) };
};

// Annotations and reference lines are left out: the chart's sentences or caption state them.
const xyChart = (
  scene: XyScene,
  { thin }: SlackChartOptions
): SlackChart | undefined => {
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
  // An ordinal axis has no samples to drop.
  const thinned = thin === true && axes.x.scale !== 'ordinal';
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
    // Slack would keep one of two values at a category.
    series.some(
      ({ marks }) => new Set(marks.map(({ x }) => x)).size !== marks.length
    ) ||
    // Filling a series that misses categories expands it to all of them; past
    // Slack's limits the chart falls back anyway, so a sparse split chart is not expanded.
    ((series.length > SLACK_LIMITS.dataVisualizationSeries ||
      (!thinned &&
        scene.categories.length > SLACK_LIMITS.dataVisualizationPoints)) &&
      series.some(({ marks }) => marks.length !== scene.categories.length))
  ) {
    return undefined;
  }
  // Before any value is filled, so a chart that falls back builds none.
  const categories = slackXyCategories(scene, series);
  if (!evenlySpaced({ ...scene, categories })) {
    return undefined;
  }
  const fitted = series.map(
    (entry) => slackXyValues(scene, [entry]).values[0]!
  );
  const thinning = thinned
    ? thinToExtremes(fitted, categories.length)
    : { kept: new Set(categories.keys()), ends: [], step: 1 };
  if (!thinning) {
    return undefined;
  }
  const kept = (_: unknown, index: number) => thinning.kept.has(index);
  const shown = categories.filter(kept);
  const { labels: axisLabels, shared } = categoryLabels({
    ...scene,
    categories: shown,
  });
  const names = series.map(({ label }) => label);
  const short = fittedLabels(
    names,
    // A time axis's labels are dates, which an ellipsis would misstate.
    ...(axes.x.scale === 'time' ? [] : [axisLabels])
  );
  if (!short) {
    return undefined;
  }
  const [seriesNames, labels = axisLabels] = short.groups as [
    string[],
    string[]?,
  ];
  const scale = percentScale(axes.y);
  const values = fitted.map((entry) => entry.filter(kept));
  const data: SlackDataVisualizationDatum[][] = [];
  for (const entry of values) {
    const points = valuesAt(entry, shown);
    if (!points) {
      return undefined;
    }
    data.push(
      points.map(({ value }, index) => ({
        label: labels[index]!,
        value: scale(value),
      }))
    );
  }
  const notes = [filledNote(values.flat()), endsNote(thinning)].filter(
    (text) => text !== undefined
  );
  const note = notes.length > 0 ? notes.join(' ') : undefined;
  const xLabel = withSharedDate(axes.x, shared);
  const yLabel = axes.y && withUnit(axes.y, scene.locale);
  return {
    chart: {
      type: mark,
      series: seriesNames.map((name, index) => ({
        name,
        data: data[index]!,
      })),
      axis_config: {
        categories: labels,
        ...(xLabel ? { x_label: xLabel } : {}),
        ...(yLabel ? { y_label: yLabel } : {}),
      },
    },
    ...(note ? { note } : {}),
    ...(short.shortened ? { shortened: short.shortened } : {}),
  };
};

// A fractional percent's 0.12 is 12%.
const percentScale = (
  axis: SceneAxis | undefined
): ((value: number) => number) =>
  axis?.format.kind === 'percent' && axis.format.fractional !== false
    ? (value) => Number((value * 100).toPrecision(15))
    : (value) => value;

type ThinnedEnd = 'first' | 'last';

interface Thinning {
  /** The indices of the categories kept. */
  readonly kept: ReadonlySet<number>;
  /** The first or last category kept beside an evenly spaced subset, nearer its neighbour than the rest. */
  readonly ends: readonly ThinnedEnd[];
  readonly step: number;
}

/**
 * At most Slack's points of `length` categories that keep every series'
 * highest and lowest value. Only steps that can keep half what the fewest
 * `step` past the limit would are tried. Every `step`th, ending as late as it
 * can, at the fewest `step` that keeps them, unless that keeps under half;
 * then, from the fewest `step` up, every `step`th with the first, the last or
 * both categories added, ending as late as it can and within the limit.
 * Failing that, the evenly spaced subset found; else none.
 */
const thinToExtremes = (
  values: readonly (readonly FittedValue[])[],
  length: number
): Thinning | undefined => {
  const limit = SLACK_LIMITS.dataVisualizationPoints;
  const all = Array.from({ length }, (_, index) => index);
  if (length <= limit) {
    return { kept: new Set(all), ends: [], step: 1 };
  }
  const holders = values.flatMap((series) => {
    const ys = series.flatMap(({ y }) =>
      y !== null && Number.isFinite(y) ? [y] : []
    );
    if (ys.length === 0) {
      return [];
    }
    const ends = [
      ys.reduce((low, y) => Math.min(low, y)),
      ys.reduce((high, y) => Math.max(high, y)),
    ];
    return ends.map((end) =>
      series.flatMap(({ y }, index) => (y === end ? [index] : []))
    );
  });
  // Every `step`th category, `phase` before the last and back: at most Slack's points at any step tried.
  const subset = (step: number, phase: number) => {
    const kept = new Set<number>();
    for (let index = length - 1 - phase; index >= 0; index -= step) {
      kept.add(index);
    }
    return kept;
  };
  const sets = holders.map((indices) => new Set(indices));
  // The phases at `step`, latest first, whose subsets hold every extreme in `required`: only the rarest one's phases can.
  const phasesAt = (step: number, required: readonly number[]): number[] => {
    if (required.length === 0) {
      return Array.from({ length: step }, (_, phase) => phase);
    }
    const rarest = required.reduce((fewer, holder) =>
      holders[holder]!.length < holders[fewer]!.length ? holder : fewer
    );
    return [
      ...new Set(holders[rarest]!.map((index) => (length - 1 - index) % step)),
    ]
      .sort((a, b) => a - b)
      .filter((phase) =>
        required.every((holder) => {
          for (let index = length - 1 - phase; index >= 0; index -= step) {
            if (sets[holder]!.has(index)) {
              return true;
            }
          }
          return false;
        })
      );
  };
  const everyHolder = holders.map((_, holder) => holder);
  const fewest = Math.ceil(length / limit);
  const most = subset(fewest, 0).size;
  // Past the step that can keep half of `most`, an evenly spaced subset keeps too few.
  const steps: number[] = [];
  for (
    let step = fewest;
    step < length && Math.ceil(length / step) * 2 >= most;
    step++
  ) {
    steps.push(step);
  }

  let even: Thinning | undefined;
  for (const step of steps) {
    const [phase] = phasesAt(step, everyHolder);
    if (phase !== undefined) {
      even = { kept: subset(step, phase), ends: [], step };
      break;
    }
  }
  if (even && even.kept.size * 2 >= most) {
    return even;
  }

  for (const step of steps) {
    for (const added of ENDS_TRIED) {
      const indices = added.map((end) => (end === 'first' ? 0 : length - 1));
      const required = everyHolder.filter(
        (holder) => !indices.some((index) => sets[holder]!.has(index))
      );
      for (const phase of phasesAt(step, required)) {
        const kept = subset(step, phase);
        if (indices.some((index) => kept.has(index))) {
          continue;
        }
        if (kept.size + indices.length <= limit) {
          indices.forEach((index) => kept.add(index));
          return { kept, ends: added, step };
        }
      }
    }
  }
  return even;
};

const ENDS_TRIED: readonly (readonly ThinnedEnd[])[] = [
  ['first'],
  ['last'],
  ['first', 'last'],
];

const ORDINAL_SUFFIX: Record<string, string> = {
  one: 'st',
  two: 'nd',
  few: 'rd',
  other: 'th',
};
const ordinals = new Intl.PluralRules('en', { type: 'ordinal' });

/** Which end a thinned chart adds beside its every nth point, as one sentence; none when it adds neither. */
const endsNote = ({ ends, step }: Thinning): string | undefined => {
  if (ends.length === 0) {
    return undefined;
  }
  const nth = `${step}${ORDINAL_SUFFIX[ordinals.select(step)]}`;
  const which = ends.length === 2 ? 'the first and the last' : `the ${ends[0]}`;
  const close =
    ends.length === 2
      ? 'its first two and last two points are'
      : `its ${ends[0]} two points are`;
  // Holds beside the chart's table too, where the envelope puts it in the chart's place.
  return `Where Slack draws this chart, it shows every ${nth} point and ${which}, so ${close} closer together than drawn.`;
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

// One point per category, or none when a category has no value: Slack draws no gaps.
const valuesAt = (
  values: readonly FittedValue[],
  categories: readonly XyCategory[]
): SlackDataVisualizationDatum[] | undefined => {
  const points = categories.map(({ label }, index) => ({
    label,
    value: values[index]!.y,
  }));
  return points.every(
    (point): point is SlackDataVisualizationDatum =>
      // A fill can overflow; JSON would send it as `null`.
      point.value !== null && Number.isFinite(point.value)
  )
    ? points
    : undefined;
};

const pieChart = (scene: PartitionScene): SlackChart | undefined => {
  const { layers, nodes, shape } = scene;
  if (
    scene.empty ||
    (shape !== 'pie' && shape !== 'donut') ||
    layers.length !== 1
  ) {
    return undefined;
  }
  const short = fittedLabels(nodes.map(({ label }) => label));
  return (
    short && {
      chart: {
        type: 'pie',
        segments: nodes.map(({ value }, index) => ({
          label: short.groups[0]![index]!,
          value,
        })),
      },
      ...(short.shortened ? { shortened: short.shortened } : {}),
    }
  );
};

/** The Slack-drawn chart for `scene`, when Slack can draw what it shows, the note on any values it fills in, and the one on any labels it shortens. */
const sceneToSlackChart = (
  scene: Scene,
  options: SlackChartOptions
):
  | { block: SlackDataVisualizationBlock; note?: string; shortened?: string }
  | undefined => {
  if (!scene.title) {
    return undefined;
  }
  const drawn =
    scene.kind === 'xy'
      ? xyChart(scene, options)
      : scene.kind === 'partition'
        ? pieChart(scene)
        : undefined;
  return (
    drawn && {
      block: {
        type: 'data_visualization',
        title: scene.title,
        chart: drawn.chart,
      },
      ...(drawn.note ? { note: drawn.note } : {}),
      ...(drawn.shortened ? { shortened: drawn.shortened } : {}),
    }
  );
};

/** The circle emoji nearest a `#rrggbb` color's hue; black or white where it has none. */
const colorCircle = (color: SceneColor): string => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(
    (i) => parseInt(color.slice(i, i + 2), 16) / 255
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const chroma = max - min;
  if (chroma < 0.15) {
    return light < 0.5 ? '\u26AB' : '\u26AA';
  }
  const hue =
    60 *
    (max === r
      ? ((g - b) / chroma + 6) % 6
      : max === g
        ? (b - r) / chroma + 2
        : (r - g) / chroma + 4);
  if (hue < 15 || hue >= 345) {
    return '\u{1F534}';
  }
  if (hue < 40) {
    return light < 0.35 ? '\u{1F7E4}' : '\u{1F7E0}';
  }
  if (hue < 70) {
    return '\u{1F7E1}';
  }
  return hue < 170 ? '\u{1F7E2}' : hue < 260 ? '\u{1F535}' : '\u{1F7E3}';
};

/** `text` with the three characters `mrkdwn` reads as markup escaped, so it stays literal. */
const escapeMrkdwn = (text: string) =>
  text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');

/** One line per distinct name, resolved color and span: its circle, bold name, then when each happened. */
const eventLines = (events: readonly SceneEventText[]): string[] => {
  const groups = new Map<
    string,
    { head: string; whens: string[]; span: boolean }
  >();
  for (const { name, when, span, color } of events) {
    const key = `${color}|${span}|${name ?? ''}`;
    const group = groups.get(key) ?? {
      head: `${colorCircle(color)} *${escapeMrkdwn(name ?? 'Event')}*`,
      whens: [],
      span,
    };
    group.whens.push(escapeMrkdwn(when));
    groups.set(key, group);
  }
  return [...groups.values()].map(
    ({ head, whens, span }) =>
      `${head} \u00B7 ${whens.join(span ? '; ' : ', ')}`
  );
};

/**
 * A chart Scene on Slack: its sentences, then the chart Slack draws, carrying
 * its table as the fallback, a line counting any values it fills in, a line
 * naming in full any labels it shortens to fit Slack, and with
 * `summary` or `annotations` `'below'` those as captions, then its link; or its
 * Markdown as Block Kit when Slack cannot draw it.
 */
export const chartSceneToSlack = (
  scene: Scene,
  baseUrl?: string,
  slack: SlackChartOptions = {}
): SlackBlock[] => {
  const options = baseUrl === undefined ? {} : { baseUrl };
  const drawn = sceneToSlackChart(scene, slack);
  if (!drawn) {
    return markdownContentToEnvelopeBlocks(sceneToMarkdown(scene), options);
  }
  const {
    summary,
    sentences: described,
    events,
    table,
    link,
  } = sceneMarkdownParts(scene);
  // A sentence past a context element's limit stays above the chart, where Markdown splits it.
  const fits = (texts: readonly string[]) =>
    texts.every(({ length }) => length <= SLACK_LIMITS.contextElementChars);
  const annotationsBelow = slack.annotations !== 'above';
  const lines = annotationsBelow
    ? eventLines(sceneEventTexts(scene)).join('\n')
    : '';
  const refs = annotationsBelow ? sceneReferenceLines(scene) : [];
  const below =
    annotationsBelow &&
    lines.length <= SLACK_LIMITS.sectionTextChars &&
    fits(refs);
  const caption = below ? refs : [];
  const marked: SlackBlock[] =
    below && lines
      ? [{ type: 'section', text: { type: 'mrkdwn', text: lines } }]
      : [];
  const placement =
    slack.summary === 'below' && !fits([scene.summary])
      ? 'above'
      : (slack.summary ?? 'above');
  const sentences = placement === 'above' ? [summary, described] : described;
  const context = (texts: readonly string[]): SlackBlock[] =>
    texts.length > 0
      ? [
          {
            type: 'context',
            elements: texts.map((text) => ({ type: 'plain_text', text })),
          },
        ]
      : [];
  return [
    ...markdownContentToEnvelopeBlocks(
      below ? sentences : [sentences, events],
      options
    ),
    slackWithFallback(
      drawn.block,
      markdownContentToEnvelopeBlocks(
        placement === 'none' ? [summary, table] : table,
        options
      )
    ),
    ...context(placement === 'below' ? [scene.summary] : []),
    ...context(drawn.note ? [drawn.note] : []),
    ...context(drawn.shortened ? [drawn.shortened] : []),
    ...marked,
    ...context(caption),
    ...markdownContentToEnvelopeBlocks(link, options),
  ];
};
