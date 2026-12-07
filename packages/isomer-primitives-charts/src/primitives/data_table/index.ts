/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChartPrimitiveConfig } from '../../render';
import { defaultChartPrimitiveConfig } from '../defaults';
import { definePrimitive } from '../define';

import { catalog } from './catalog';
import { examples } from './examples';
import { icon } from './icon';
import { tablePrimitiveParts } from './primitive';
import { type DataTableNode, schema } from './schema';

export { catalog as dataTableCatalog } from './catalog';
export { examples as dataTableExamples } from './examples';
export {
  type TableAlignment,
  type TableCell,
  type TableColumn,
  type TableOrder,
  type TableRow,
  type TableScene,
} from './scene';
export {
  type DataTableColumn,
  type DataTableNode,
  type DataTableSummary,
  DATA_TABLE_KEY_RULE,
  DATA_TABLE_RULES,
  DATA_TABLE_SUMMARIES,
  schema as dataTableSchema,
} from './schema';

/** The `dataTable` primitive, drawing through `config`. */
export const defineDataTablePrimitive = (config: ChartPrimitiveConfig) =>
  definePrimitive({
    type: 'dataTable',
    catalog,
    icon,
    examples,
    schema,
    ...tablePrimitiveParts<DataTableNode>(config, { dataTable: true }),
  });

/** {@link defineDataTablePrimitive} with the pack's defaults. */
export const dataTablePrimitive = defineDataTablePrimitive(
  defaultChartPrimitiveConfig
);
