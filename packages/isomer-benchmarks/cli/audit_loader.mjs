/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fileURLToPath } from 'node:url';

import audit from './audit_shared.cjs';

export const resolve = async (specifier, context, nextResolve) => {
  try {
    const result = await nextResolve(specifier, context);
    return result;
  } catch (error) {
    audit.recordUnresolved(specifier, context.parentURL, error);
    throw error;
  }
};

export const load = async (url, context, nextLoad) => {
  try {
    const result = await audit.withoutTraceAsync(url, () =>
      nextLoad(url, context)
    );
    if (url.startsWith('file:')) {
      audit.recordPath(fileURLToPath(url));
    }
    return result;
  } catch (error) {
    if (url.startsWith('file:')) {
      audit.recordLoadFailure(url, error);
    }
    throw error;
  }
};
