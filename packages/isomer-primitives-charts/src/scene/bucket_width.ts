/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The bucket width over ascending distinct x positions, as Elastic Charts' `minInterval` is: `interval`, no wider than their smallest spacing, which is the width without one. */
export const bucketWidth = (
  xs: readonly number[],
  interval: number | undefined
): number | undefined => {
  const width = xs.reduce(
    (bucket, x, index) =>
      index === 0 ? bucket : Math.min(bucket, x - xs[index - 1]!),
    interval ?? Number.POSITIVE_INFINITY
  );
  return Number.isFinite(width) ? width : undefined;
};
