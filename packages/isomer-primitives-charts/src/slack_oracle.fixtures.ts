/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isDeepStrictEqual } from 'node:util';

import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';
import { expect } from 'vitest';

import type { ChartNode } from './primitives/resolve_chart';
import type { SceneAxis } from './primitives/xy_chart/scene';
import type { Scene } from './scene/types';
import { expectInOrder, squash, tableOf } from './surface_parity.fixtures';
import { categoryLabels } from './text/slack_axis_labels';
import { type SlackChartOptions, slackXyValues } from './text/slack_chart';

/** A chart Slack draws, read back as its title, categories and each series' or segment's values. */
const chartReading = (chart: {
  type: string;
  segments?: { label: string; value: number }[];
  series?: { name: string; data: { label: string; value: number }[] }[];
  axis_config?: { categories: string[] };
}) =>
  chart.type === 'pie'
    ? { segments: chart.segments }
    : {
        categories: chart.axis_config?.categories,
        series: chart.series?.map(({ name, data }) => ({
          name,
          values: chart.axis_config?.categories.map(
            (category) => data.find(({ label }) => label === category)?.value
          ),
        })),
      };

/** A fractional percent's 0.12, as Slack draws it: 12. */
const asDrawn = (axis: SceneAxis | undefined, y: number) =>
  axis?.format.kind === 'percent' && axis.format.fractional !== false
    ? Number((y * 100).toPrecision(15))
    : y;

/**
 * The categories a `slack.thin` chart keeps: every nth, n from the fewest past
 * Slack's points up while every nth can keep half of every nth at the fewest
 * n, ending as late as it can, the first such that keeps each
 * series' lowest and highest value, unless it keeps under half of every nth at
 * the fewest n ending on the last; then, n from the fewest up, every nth with
 * the first, the last or both added, ending as late as it can, the first of
 * those that holds them within Slack's points. Failing both, that wider step;
 * failing all, none.
 */
const thinnedIndices = (
  values: readonly (readonly { y: number | null }[])[],
  length: number,
  thin: boolean
): number[] | undefined => {
  const limit = SLACK_LIMITS.dataVisualizationPoints;
  const all = Array.from({ length }, (_, index) => index);
  if (!thin || length <= limit) {
    return all;
  }
  const holds = (kept: readonly number[]) =>
    values.every((series) => {
      const ys = series.flatMap(({ y }) =>
        typeof y === 'number' && Number.isFinite(y) ? [y] : []
      );
      const shownYs = kept.map((index) => series[index]!.y);
      return (
        ys.length === 0 ||
        (shownYs.includes(Math.min(...ys)) && shownYs.includes(Math.max(...ys)))
      );
    });
  const everyNth = (step: number, offset: number) =>
    all.filter((index) => (length - 1 - index) % step === offset);
  const range = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, index) => from + index);
  const fewest = Math.ceil(length / limit);
  const most = everyNth(fewest, 0).length;
  const steps = range(fewest, length).filter(
    (step) => Math.ceil(length / step) * 2 >= most
  );
  const even = steps
    .flatMap((step) => range(0, step).map((offset) => everyNth(step, offset)))
    .find(holds);
  if (even && even.length * 2 >= most) {
    return even;
  }
  const withEnds = steps
    .flatMap((step) =>
      [[0], [length - 1], [0, length - 1]].flatMap((ends) =>
        range(0, step).flatMap((offset) => {
          const base = everyNth(step, offset);
          return ends.some((index) => base.includes(index))
            ? []
            : [[...base, ...ends]];
        })
      )
    )
    .find((kept) => kept.length <= limit && holds(kept));
  return withEnds ?? even;
};

/**
 * What a Scene shows, read as {@link chartReading} reads a chart: an xy Scene's series its legend shows, each missing value filled as Kibana draws it.
 * With `slack.thin`, a continuous axis past Slack's points keeps the categories {@link thinnedIndices} names, and shows none when it names none; a time axis's labels are shortened as `slack_chart.test.ts` checks.
 */
export const sceneReading = (scene: Scene, slack: SlackChartOptions = {}) => {
  if (scene.kind === 'partition') {
    return {
      segments: scene.nodes.map(({ label, value }) => ({ label, value })),
    };
  }
  if (scene.kind !== 'xy') {
    return undefined;
  }
  const shown = new Set(
    scene.legend.items.flatMap(({ key, hidden }) => (hidden ? [] : [key]))
  );
  const series = scene.layers.flatMap((layer) =>
    layer.kind === 'series' && shown.has(layer.series.key) ? [layer.series] : []
  );
  const { categories, values } = slackXyValues(scene, series);
  const indices = thinnedIndices(
    values,
    categories.length,
    slack.thin === true && scene.axes.x.scale !== 'ordinal'
  );
  if (indices === undefined) {
    return undefined;
  }
  const kept = (_: unknown, index: number) => indices.includes(index);
  return {
    categories: categoryLabels({
      ...scene,
      categories: categories.filter(kept),
    }).labels,
    series: series.map(({ label, axis }, index) => ({
      name: label,
      values: values[index]!.filter(kept).map(({ y }) =>
        y === null ? undefined : asDrawn(scene.axes[axis], y)
      ),
    })),
  };
};

/**
 * A chart Slack draws itself shows the Scene's categories, series and values, or its slices, under its title, each label it shortens ({@link readsAs}) in full in its text, and stands for this Scene alone: a matched chart leaves `read.charts`.
 * Any other Scene carries its table, as {@link expectSlackTable} states.
 */
export const expectSlackChartOrTable = (
  read: ReturnType<typeof readSlack>,
  { node, scene }: { node: ChartNode; scene: Scene }
) => {
  const reading = sceneReading(scene, 'slack' in node ? node.slack : {});
  const index = read.charts.findIndex(
    ({ title, chart }) =>
      title === scene.title && readsAs(chartReading(chart), reading)
  );
  if (index === -1) {
    expectSlackTable(read, scene);
    return;
  }
  const shortened: string[] = [];
  readsAs(chartReading(read.charts[index]!.chart), reading, shortened);
  for (const label of shortened) {
    expect(read.text).toContain(label);
  }
  read.charts.splice(index, 1);
};

/**
 * Whether a chart's `drawn` reading shows the Scene's `full` one: equal, but
 * for a label past Slack's 20 characters drawn as its start and end either
 * side of one ellipsis, within them. Each label so drawn joins `shortened`.
 */
const readsAs = (
  drawn: unknown,
  full: unknown,
  shortened: string[] = []
): boolean => {
  if (typeof drawn === 'string' && typeof full === 'string') {
    if (drawn === full) {
      return true;
    }
    const abbreviates =
      full.length > SLACK_LIMITS.dataVisualizationLabelChars &&
      drawn.length <= SLACK_LIMITS.dataVisualizationLabelChars &&
      [...drawn].some(
        (char, at) =>
          char === '…' &&
          full.startsWith(drawn.slice(0, at)) &&
          full.endsWith(drawn.slice(at + 1))
      );
    if (abbreviates) {
      shortened.push(full);
    }
    return abbreviates;
  }
  if (Array.isArray(drawn) && Array.isArray(full)) {
    return (
      drawn.length === full.length &&
      drawn.every((entry, at) => readsAs(entry, full[at], shortened))
    );
  }
  if (
    typeof drawn === 'object' &&
    drawn !== null &&
    typeof full === 'object' &&
    full !== null &&
    !Array.isArray(drawn) &&
    !Array.isArray(full)
  ) {
    const keys = Object.keys(drawn);
    return (
      isDeepStrictEqual(keys.sort(), Object.keys(full).sort()) &&
      keys.every((key) =>
        readsAs(
          (drawn as Record<string, unknown>)[key],
          (full as Record<string, unknown>)[key],
          shortened
        )
      )
    );
  }
  return isDeepStrictEqual(drawn, full);
};

const SLACK_TABLE = {
  rows: SLACK_LIMITS.tableRows,
  columns: SLACK_LIMITS.tableColumns,
};

const SLACK_DATA_TABLE = {
  rows: SLACK_LIMITS.dataTableRows,
  columns: SLACK_LIMITS.dataTableColumns,
};

const filled = (table: string[][]) =>
  table.map((row) => row.map((cell) => cell || '—'));

/**
 * A table Scene is a native `data_table` in its starting order, cut to Slack's caps, or a `table` when it has a footer.
 * Any other Scene's table, in `data` order, is native when it fits those caps and rich text holding every cell as `heading: cell` when it does not.
 */
const expectSlackTable = (
  { text, tables, dataTables }: ReturnType<typeof readSlack>,
  scene: Scene
) => {
  if (scene.kind === 'table' && !scene.table.footer) {
    const table = tableOf(scene, scene.order, SLACK_DATA_TABLE);
    if (table) {
      expect(dataTables).toContainEqual(filled(table));
    }
    return;
  }
  const table =
    scene.kind === 'table'
      ? tableOf(scene, scene.order, SLACK_TABLE)
      : tableOf(scene);
  if (!table) {
    return;
  }
  const fits =
    table.length <= SLACK_TABLE.rows &&
    table.every((row) => row.length <= SLACK_TABLE.columns);
  if (fits) {
    expect(tables).toContainEqual(filled(table));
  } else {
    const [header = [], ...body] = table;
    expectInOrder(
      squash(text),
      body.flatMap((row) =>
        row.map((cell, column) => {
          const heading = header[column] ?? '';
          return squash(heading.trim() ? `${heading}: ${cell}` : cell);
        })
      )
    );
  }
};

/** mrkdwn as Slack shows it: links as their label, then entities decoded. */
const readMrkdwn = (
  mrkdwn: string,
  links: { href: string; label: string }[]
): string =>
  mrkdwn
    .replace(/<([^|>]+)\|([^>]*)>/g, (_, href: string, label: string) => {
      links.push({ href, label: decode(label) });
      return label;
    })
    .split(/(&lt;|&gt;|&amp;)/)
    .map(decode)
    .join('');

const decode = (text: string) =>
  text.replace(/&lt;|&gt;|&amp;/g, (entity) =>
    entity === '&lt;' ? '<' : entity === '&gt;' ? '>' : '&'
  );

/** Every string Slack shows, in block order; each native table and data table as rows of strings; each link. */
export const readSlack = (blocks: readonly unknown[]) => {
  const texts: string[] = [];
  const tables: string[][][] = [];
  const dataTables: string[][][] = [];
  const links: { href: string; label: string }[] = [];
  const charts: {
    title: string;
    chart: Parameters<typeof chartReading>[0];
  }[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    const block = value as Record<string, unknown>;
    if (block.type === 'data_visualization') {
      charts.push(block as (typeof charts)[number]);
      return;
    }
    if (block.type === 'table') {
      tables.push(
        (block.rows as { text: string }[][]).map((row) =>
          row.map(({ text }) => text)
        )
      );
      return;
    }
    if (block.type === 'data_table') {
      dataTables.push(
        (block.rows as { text?: string; value?: number }[][]).map((row) =>
          row.map(({ text, value }) => text ?? String(value))
        )
      );
      return;
    }
    if (block.type === 'mrkdwn' && typeof block.text === 'string') {
      texts.push(readMrkdwn(block.text, links));
      return;
    }
    if (block.type === 'link' && typeof block.url === 'string') {
      const label = typeof block.text === 'string' ? block.text : block.url;
      links.push({ href: block.url, label });
      texts.push(label);
      return;
    }
    if (typeof block.text === 'string') {
      texts.push(block.text);
    }
    // A layout's `fallback` is for clients that cannot draw it, so what is posted is read without it.
    Object.entries(block).forEach(
      ([key, entry]) => key !== 'fallback' && visit(entry)
    );
  };
  visit(blocks);
  return { text: texts.join('\n'), tables, dataTables, links, charts };
};
