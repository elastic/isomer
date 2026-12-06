/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveCatalogEntry } from '@elastic/isomer-sdk/schema';

import { dataTableTopHosts } from './examples';

/** What an agent reads to choose `dataTable`: purpose, when to use it, and an example. */
export const catalog: PrimitiveCatalogEntry = {
  type: 'dataTable',
  name: 'Data table',
  purpose:
    'Explore rows of values a reader sorts, pages and selects, with formats, colored cells, bars and a summary row.',
  useWhen: [
    'The reader needs exact values rather than a shape.',
    'Several measures are wanted side by side for each of many categories.',
    'Many rows, or rows the reader will sort, page or select cells in.',
    'Values need colored cells, bars or a summary row.',
    'A Lens data table or a Discover session is shown.',
  ],
  avoidWhen: [
    'A few rows are shown as they are: use `table`.',
    'The point is a trend or a comparison of sizes: use `xyChart`.',
    'There is one number to report: use `metric`.',
  ],
  example: dataTableTopHosts,
};
