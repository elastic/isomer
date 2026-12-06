/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chartsIcon } from '../../theme';

/** A ruled header row above plain rules. */
export const icon = chartsIcon(
  ({ fg, muted }) =>
    `<path d="M3 3.5h10M3 6h10" stroke="${fg}"/><path d="M3 8.5h10M3 11h10M3 13.5h10" stroke="${muted}"/>`
);
