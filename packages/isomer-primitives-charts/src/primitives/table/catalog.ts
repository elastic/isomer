/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveCatalogEntry } from '@elastic/isomer-sdk/schema';

import { tableServiceOwners } from './examples';

/** What an agent reads to choose `table`: purpose, when to use it, and an example. */
export const catalog: PrimitiveCatalogEntry = {
  type: 'table',
  name: 'Table',
  purpose:
    'Show a few rows of values as they are, in a plain table: every row in the order given, formatted, with nothing to sort, page or decorate.',
  useWhen: [
    'A handful of rows is the answer, read top to bottom as given.',
    'The reader needs exact values, and the table reads the same in Slack, Markdown and text as on screen.',
  ],
  avoidWhen: [
    'The reader will explore the rows, by sorting or paging many of them, or values need colored cells, bars or a summary row: use `dataTable`.',
    'The point is a trend or a comparison of sizes: use `xyChart`.',
    'There is one number to report: use `metric`.',
  ],
  example: tableServiceOwners,
};
