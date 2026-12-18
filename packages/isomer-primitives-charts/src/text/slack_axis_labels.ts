/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';

import { dateFormat, dateFormatter, numberFormat } from '../format';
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

/** `title` with `aside` in parentheses, unless that would pass Slack's limit; `aside` alone with no title. */
const withAside = (title: string | undefined, aside: string): string => {
  if (!title) {
    return aside;
  }
  const labelled = `${title} (${aside})`;
  return labelled.length > SLACK_LIMITS.dataVisualizationAxisLabelChars
    ? title
    : labelled;
};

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
  const named =
    title !== undefined &&
    new RegExp(`(^|[^\\p{L}])${escapeRegExp(unit)}($|[^\\p{L}])`, 'iu').test(
      title
    );
  return named ? title : withAside(title, unit);
};

/** The x axis title with the date every category shares in parentheses, as {@link withUnit} adds a unit. */
export const withSharedDate = (
  { title }: SceneAxis,
  shared: string | undefined
): string | undefined => (shared ? withAside(title, shared) : title);

const DATE_FIELDS = [
  'year',
  'month',
  'day',
  'hour',
  'minute',
  'second',
] as const;

const SHARED_FIELDS = ['year', 'month', 'day'] as const;

// The part types a calendar names its year by.
const YEAR_PARTS = new Set(['year', 'relatedYear', 'yearName']);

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

export interface CategoryLabels {
  readonly labels: string[];
  /** The date, time zone name, or both, the x format prints that `labels` leave out, the same at every category. */
  readonly shared?: string;
}

/** Whether `shared` fits the x label, alone or after `title` in parentheses. */
const captionFits = (title: string | undefined, shared: string): boolean =>
  (title ? `${title} (${shared})` : shared).length <=
  SLACK_LIMITS.dataVisualizationAxisLabelChars;

/**
 * On a time axis, the fewest date and time fields that tell every category
 * apart, with the format's time zone name: always for labels in the x format,
 * and for `display` strings only when they do not fit Slack. A zone name every
 * label in the x format shares is stated once, with the date they share.
 */
export const categoryLabels = ({
  axes: { x },
  categories,
  locale,
  timeZone: sceneTimeZone,
}: XyScene): CategoryLabels => {
  const labels = categories.map(({ label }) => label);
  if (x.scale !== 'time' || categories.length === 0) {
    return { labels };
  }
  const epochs = categories.map((category) => Number(category.x));
  const first = epochs[0]!;
  const own =
    x.format.kind === 'date'
      ? dateFormatter(x.format, { locale, timeZone: sceneTimeZone })
      : undefined;
  const formatted =
    own !== undefined &&
    epochs.every(
      (epoch, index) =>
        Number.isFinite(epoch) && own.format(epoch) === labels[index]
    );
  const fit = fits(labels);
  if (!formatted && fit) {
    return { labels };
  }
  const shown: ReadonlySet<string> = new Set(
    formatted
      ? own
          .formatToParts(first)
          .map(({ type }) => (YEAR_PARTS.has(type) ? 'year' : type))
      : []
  );
  const compared: readonly string[] = shown.has('fractionalSecond')
    ? [...DATE_FIELDS, 'fractionalSecond']
    : DATE_FIELDS;
  const { timeZone, title } = x;
  const fields = dateFormat('en', {
    ...DATE,
    ...SECONDS,
    month: '2-digit',
    fractionalSecondDigits: 3,
    hourCycle: 'h23',
    timeZone,
  });
  const parts = epochs.map((epoch) =>
    Object.fromEntries(
      fields.formatToParts(epoch).map(({ type, value }) => [type, value])
    )
  );
  const {
    hour12,
    timeStyle,
    timeZoneName: named,
  } = x.format.kind === 'date' ? x.format : {};
  // A `long` or `full` `timeStyle` prints a zone name without `timeZoneName`.
  const timeZoneName =
    named ??
    (shown.has('timeZoneName')
      ? timeStyle === 'full'
        ? 'long'
        : 'short'
      : undefined);
  const zones = new Set(
    formatted && shown.has('timeZoneName')
      ? epochs.map(
          (epoch) =>
            own.formatToParts(epoch).find(({ type }) => type === 'timeZoneName')
              ?.value
        )
      : []
  );
  const [zone] = zones.size === 1 ? zones : [];

  const labelled = (
    rung: Intl.DateTimeFormatOptions,
    zoned: boolean
  ): CategoryLabels | undefined => {
    const format = dateFormat(locale, {
      ...rung,
      hour12,
      timeZone,
      ...(timeZoneName && zoned ? { timeZoneName } : {}),
    });
    const short = epochs.map((epoch) => format.format(epoch));
    if (!fits(short)) {
      return undefined;
    }
    const dropped = SHARED_FIELDS.filter(
      (field) => shown.has(field) && !(field in rung)
    );
    let date: string | undefined;
    if (dropped.length > 0) {
      const options: Intl.DateTimeFormatOptions = {
        ...(dropped.some((field) => field !== 'year') ? DAY : {}),
        ...(dropped.includes('year') ? { year: DATE.year } : {}),
        timeZone,
      };
      const caption = dateFormat(locale, options);
      // Calendars other than the Gregorian can change year or month where it does not.
      const captions = new Set(epochs.map((epoch) => caption.format(epoch)));
      if (captions.size === 1) {
        date = zoned
          ? caption.format(first)
          : dateFormat(locale, { ...options, timeZoneName }).format(first);
      }
    }
    if (zoned) {
      return date ? { labels: short, shared: date } : { labels: short };
    }
    const shared = date ?? zone!;
    return captionFits(title, shared) ? { labels: short, shared } : undefined;
  };

  for (const rung of LABEL_RUNGS) {
    const ambiguous = compared.some(
      (field) =>
        !(field in rung) &&
        parts.some((part) => part[field] !== parts[0]![field])
    );
    if (ambiguous) {
      continue;
    }
    const within = Object.keys(rung).every((field) => shown.has(field));
    const dropsField = DATE_FIELDS.some(
      (field) => shown.has(field) && !(field in rung)
    );
    // Labels that fit lose a field they print, or a zone name they share, and gain none.
    const result =
      (zone !== undefined && (!fit || within)
        ? labelled(rung, false)
        : undefined) ??
      (!fit || (within && dropsField) ? labelled(rung, true) : undefined);
    if (result) {
      return result;
    }
  }
  return { labels };
};
