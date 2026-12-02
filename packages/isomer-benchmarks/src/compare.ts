/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BenchResult, Measure, Scenario } from './results';

/** One measure of one scenario, as each side's median and the change from `a` to `b`. */
export interface Delta {
  a: number;
  b: number;
  delta: number;
  /** The change as a percentage of `a`; `null` when `a` is 0. */
  percent: number | null;
}

export type Comparison = Record<string, Record<string, Delta>>;

const own = <T>(
  record: Record<string, T> | undefined,
  key: string
): T | undefined =>
  record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;

/** Each measure both sides have a median for, per scenario, with the change from `a` to `b`. */
export const compareSummaries = (
  a: BenchResult['summary'],
  b: BenchResult['summary'],
  scenarios: readonly Scenario[],
  measures: readonly Measure[]
): Comparison =>
  Object.fromEntries(
    scenarios.map(({ name }) => [
      name,
      Object.fromEntries(
        measures.flatMap(({ key }) => {
          const before = own(own(a, name), key)?.median;
          const after = own(own(b, name), key)?.median;
          if (before === undefined || after === undefined) {
            return [];
          }
          return [
            [
              key,
              {
                a: before,
                b: after,
                delta: after - before,
                percent:
                  before === 0 ? null : ((after - before) / before) * 100,
              },
            ],
          ];
        })
      ),
    ])
  );

const fixed = (value: number, digits: number) => {
  const text = value.toFixed(digits);
  // A tiny negative difference rounds to `-0.0`.
  return Number(text) === 0 ? (0).toFixed(digits) : text;
};

const signed = (value: number, digits: number) => {
  const text = fixed(value, digits);
  return Number(text) > 0 ? `+${text}` : text;
};

const entity = (char: string): string => `&#${char.charCodeAt(0)};`;

const cell = (value: string): string => {
  const escaped = value.replace(/[&<>\\|`~*_[\]\r\n\u2028\u2029]/g, entity);
  const start = escaped.length - escaped.trimStart().length;
  const end = Math.max(start, escaped.trimEnd().length);
  return `${escaped.slice(0, start).replace(/\s/gu, entity)}${escaped.slice(start, end)}${escaped.slice(end).replace(/\s/gu, entity)}`;
};

const scenarioCell = (value: string): string =>
  value === '' ||
  value.trim() !== value ||
  /[&<>\\|`\r\n\u2028\u2029]/.test(value)
    ? `<code>${cell(value)}</code>`
    : `\`${value}\``;

/** A row per scenario and measure: each side's median, and the change in units and in percent. */
export const comparisonToMarkdown = ({
  measures,
  scenarios,
  comparison,
  labels,
}: {
  measures: readonly Measure[];
  scenarios: readonly Scenario[];
  comparison: Comparison;
  labels: { a: string; b: string };
}): string =>
  [
    `| Scenario | Measure | ${cell(labels.a)} | ${cell(labels.b)} | Change | Change (%) |`,
    '| --- | --- | ---: | ---: | ---: | ---: |',
    ...scenarios.flatMap(({ name }) =>
      measures.flatMap(({ key, label, digits }) => {
        const each = own(own(comparison, name), key);
        return each === undefined
          ? []
          : [
              `| ${scenarioCell(name)} | ${cell(label)} | ${fixed(each.a, digits)} | ${fixed(each.b, digits)} | ${signed(each.delta, digits)} | ${
                each.percent === null ? '' : `${signed(each.percent, 0)}%`
              } |`,
            ];
      })
    ),
  ].join('\n');

/** What one drawn example hashed to, its snapshot markup and its PNG, or why it couldn't be drawn. */
export type Drawn =
  | {
      markup: string;
      png: string;
      engineCharts?: number;
      fallbackCharts?: number;
    }
  | { failed: string };

/**
 * Each example that differs between two drawings of the same examples, by
 * name, with what differs: its markup, its PNG, that only one side drew it,
 * or that a side failed to draw it.
 */
export const parityProblems = (
  a: Record<string, Drawn>,
  b: Record<string, Drawn>,
  labels: { a: string; b: string }
): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .sort()
    .flatMap((name) => {
      const before = own(a, name);
      const after = own(b, name);
      if (before === undefined) {
        return [`${name}: drawn only with ${labels.b}`];
      }
      if (after === undefined) {
        return [`${name}: drawn only with ${labels.a}`];
      }
      if ('failed' in before || 'failed' in after) {
        return [
          `${name}: ${[
            ...('failed' in before
              ? [`failed with ${labels.a}: ${before.failed}`]
              : []),
            ...('failed' in after
              ? [`failed with ${labels.b}: ${after.failed}`]
              : []),
          ].join('; ')}`,
        ];
      }
      const differs = [
        ...(before.markup === after.markup ? [] : ['markup']),
        ...(before.png === after.png ? [] : ['PNG']),
      ];
      return differs.length === 0
        ? []
        : [`${name}: ${differs.join(' and ')} differ`];
    });

/** `name=value`, split at its first `=`, for the option it came from. */
export const parsePair = (
  raw: string | undefined,
  option: string
): { name: string; value: string } => {
  const at = raw?.indexOf('=') ?? -1;
  if (raw === undefined || at < 1 || at === raw.length - 1) {
    throw new Error(
      `${option} ${raw ?? ''}: give it as <package>=<value>`.trim()
    );
  }
  return { name: raw.slice(0, at), value: raw.slice(at + 1) };
};
