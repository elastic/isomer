/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_EPOCH } from '../coordinates';
import { isoDateTimeEpoch } from '../iso_date_time';
import type { PortableFormat } from '../schema';

import { dateFormat } from './intl';

type DateFormat = Extract<PortableFormat, { kind: 'date' }>;

const DEFAULT_STYLE = { dateStyle: 'medium', timeStyle: 'medium' } as const;

/**
 * The `Intl.DateTimeFormat` of `format`; its `timeZone`, when present,
 * overrides `timeZone`. Throws a `RangeError` for a time zone the environment
 * does not know.
 */
export const dateFormatter = (
  { kind: _kind, timeZone: own, hour12, ...options }: DateFormat,
  { locale, timeZone }: { locale: string; timeZone: string }
): Intl.DateTimeFormat => {
  const fields = Object.values(options).some((value) => value !== undefined);
  return dateFormat(locale, {
    timeZone: own ?? timeZone,
    hour12,
    ...(fields ? options : DEFAULT_STYLE),
  });
};

/** Formats an instant, in milliseconds since the epoch, with {@link dateFormatter}. */
export const formatDate = (
  epoch: number,
  format: DateFormat,
  context: { locale: string; timeZone: string }
): string => dateFormatter(format, context).format(epoch);

/**
 * A date cell as epoch milliseconds: a number as it is, or an ISO 8601
 * date-time with a UTC offset parsed. `undefined` when it is neither.
 */
export const toEpoch = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Math.abs(value) <= MAX_EPOCH
      ? value
      : undefined;
  }
  if (typeof value === 'string') {
    return isoDateTimeEpoch(value);
  }
  return undefined;
};
