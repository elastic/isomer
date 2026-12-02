/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const resolve = async (specifier, context, nextResolve) => {
  const result = await nextResolve(specifier, context);
  if (result.url.startsWith('file:')) {
    writeSync(4, `${JSON.stringify(fileURLToPath(result.url))}\n`);
  }
  return result;
};
