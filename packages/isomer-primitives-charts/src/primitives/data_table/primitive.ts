/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackBlock } from '@elastic/isomer-sdk/slack';

import {
  type ChartPrimitiveConfig,
  chartPrimitiveParts,
  FAILURE_HEIGHT,
  failureText,
  linkLineHeight,
  resolveForText,
} from '../../render';
import { tableSceneToSlack } from '../../text';
import type { TableNode } from '../table/schema';

import type { TableScene } from './scene';
import type { DataTableNode } from './schema';
import { tableHeight } from './size';

/**
 * The `sanitize`, `metrics` and `renderers` of a primitive drawn as a table Scene.
 * `dataTable` makes its Slack rows a `data_table` with a `table` fallback, as {@link tableSceneToSlack} does.
 */
export const tablePrimitiveParts = <TNode extends DataTableNode | TableNode>(
  config: ChartPrimitiveConfig,
  slack: { dataTable: boolean }
) => {
  const { sanitize, renderers } = chartPrimitiveParts<TNode>(config);
  const tableScene = (node: TNode) =>
    resolveForText(node, config) as TableScene;
  return {
    sanitize: (node: TNode): TNode => sanitize(node),
    metrics: {
      snapshotHeight: (node: TNode) =>
        config.guard(
          node,
          () => {
            const scene = tableScene(node);
            return tableHeight(scene) + linkLineHeight(scene);
          },
          () => FAILURE_HEIGHT
        ),
    },
    renderers: {
      ...renderers,
      slack: (node: TNode, { baseUrl }: { baseUrl?: string }) =>
        config.guard<SlackBlock[]>(
          node,
          () => tableSceneToSlack(tableScene(node), baseUrl, slack),
          () => [
            {
              type: 'rich_text',
              elements: [
                {
                  type: 'rich_text_section',
                  elements: [{ type: 'text', text: failureText(node) }],
                },
              ],
            },
          ]
        ),
    },
  };
};
