/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChartPrimitiveConfig } from '../../render';
import { tablePrimitiveParts } from '../data_table/primitive';
import { defaultChartPrimitiveConfig } from '../defaults';
import { definePrimitive } from '../define';

import { catalog } from './catalog';
import { examples } from './examples';
import { icon } from './icon';
import { schema, type TableNode } from './schema';

export { catalog as tableCatalog } from './catalog';
export { examples as tableExamples } from './examples';
export { type TableNode, TABLE_RULES, schema as tableSchema } from './schema';

/** The `table` primitive, drawing through `config`. */
export const defineTablePrimitive = (config: ChartPrimitiveConfig) =>
  definePrimitive({
    type: 'table',
    catalog,
    icon,
    examples,
    schema,
    ...tablePrimitiveParts<TableNode>(config, { dataTable: false }),
  });

/** {@link defineTablePrimitive} with the pack's defaults. */
export const tablePrimitive = defineTablePrimitive(defaultChartPrimitiveConfig);
