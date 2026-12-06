/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type PrimitiveNode, z } from '@elastic/isomer-sdk/schema';

import {
  chartCoreShape,
  checkColumnReferences,
  checkInteractions,
  COLUMN_REF_RULE,
  crossSuperRefine,
  INTERACTION_RULES,
  interactionsCoreShape,
  linkSchema,
} from '../../schema';
import {
  checkUniqueColumns,
  DATA_TABLE_RULES,
  tableColumnShape,
  tableDensitySchema,
} from '../data_table/schema';

/** The cross-field rules {@link schema} states in its description, one sentence each. */
export const TABLE_RULES = {
  uniqueColumns: DATA_TABLE_RULES.uniqueColumns,
} as const;

const TABLE_DESCRIPTION = [
  'A plain table of rows and columns, shown as they are: every row in `data` order, with no sorting, paging, colored cells, bars or summary row. Each row of `data` is one table row; the first `dimension` column shown is the row header. Its fields are a subset of `dataTable`’s.',
  ...Object.values(TABLE_RULES),
].join(' ');

const tableObjectSchema = z.object({
  type: z.literal('table'),
  ...chartCoreShape,
  ...interactionsCoreShape,
  interactions: z
    .strictObject({ link: linkSchema.optional() })
    .optional()
    .describe('A static link. A table offers nothing to select.'),
  columns: z
    .array(z.strictObject(tableColumnShape))
    .min(1)
    .optional()
    .describe(
      'The columns shown, in order. Absent means every data column in data order. Columns left out are not drawn but stay in `data`.'
    ),
  density: tableDensitySchema,
});

/** A static table: rows of `data` as they are. */
export const schema = tableObjectSchema.describe(TABLE_DESCRIPTION).check(
  crossSuperRefine<z.infer<typeof tableObjectSchema>>(
    (node, context) => {
      const columns = node.columns ?? [];
      checkColumnReferences(
        node.data,
        columns.map(({ column }, index) => ({
          path: ['columns', index, 'column'],
          id: column,
        })),
        context,
        { missing: COLUMN_REF_RULE, type: COLUMN_REF_RULE }
      );
      checkInteractions(node, context);
      checkUniqueColumns(columns, context);
    },
    [COLUMN_REF_RULE, TABLE_RULES.uniqueColumns, INTERACTION_RULES.emphasisRows]
  )
);

/** A validated `table` node. */
export type TableNode = z.infer<typeof schema> & PrimitiveNode;
