/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';

import { dateFormat, numberFormat } from '../format';
import type { SceneAxis, XyScene } from '../primitives/xy_chart/scene';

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
export const withUnit = (
  axis: SceneAxis,
  locale: string
): string | undefined => {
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
export const categoryLabels = ({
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
