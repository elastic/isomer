/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { XySeries } from '../primitives/xy_chart/scene';

/** `values` with missing ones filled as Elastic Charts' `fit` fills them. */
export const fitted = (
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
