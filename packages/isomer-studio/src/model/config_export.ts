/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StudioConfig } from '../config';

import { isRecord } from './is_record';

/** The named export a config may use instead of a default export. */
export const STUDIO_CONFIG_EXPORT = 'studioConfig';

const looksLikeStudioConfig = (value: unknown): boolean =>
  isRecord(value) &&
  (isRecord(value.runtime)
    ? isRecord(value.runtime.surfaces)
    : typeof value.runtime === 'function' ||
      (value.runtime === undefined && Array.isArray(value.presets)));

export const isStudioConfig = (value: unknown): value is StudioConfig =>
  looksLikeStudioConfig(value);

/**
 * The config a module namespace exports: its default export, unwrapping the extra `default` a CommonJS build
 * adds, else its `studioConfig` export. Otherwise whatever it default-exports, for the caller to reject.
 */
export const studioConfigExport = (namespace: unknown): unknown => {
  const outer = isRecord(namespace) ? namespace.default : undefined;
  const fallback =
    isRecord(outer) && !looksLikeStudioConfig(outer) ? outer.default : outer;
  if (isStudioConfig(fallback)) {
    return fallback;
  }
  // A CommonJS build's `exports.studioConfig` is also a property of its `default`.
  const named = [namespace, outer]
    .map((exports) =>
      isRecord(exports) ? exports[STUDIO_CONFIG_EXPORT] : undefined
    )
    .find(isStudioConfig);
  return named ?? fallback;
};
