/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  link,
  SLACK_LIMITS,
  type SlackBlock,
  type SlackDataTableCell,
  type SlackRichTextSection,
  slackWithFallback,
} from '@elastic/isomer-sdk/slack';

import type { TableColumn, TableScene } from '../primitives/data_table/scene';

import { described, sceneNotes } from './scene_text';

interface ShownColumn {
  readonly column: TableColumn;
  readonly index: number;
}

const raw = (text: string): SlackDataTableCell => ({ type: 'raw_text', text });

// Each cell keeps its formatted text; a number cell carries its value, so Slack sorts it as a number.
const dataTableOf = (scene: TableScene, shown: readonly ShownColumn[]) => {
  const values = new Map(
    scene.table.rows.map(({ row, values }) => [row, values])
  );
  const valueIndex = new Map(
    scene.table.columns.map(({ id }, index) => [id, index])
  );
  const body = scene.order
    .slice(0, SLACK_LIMITS.dataTableRows - 1)
    .map((position) => {
      const { row, cells } = scene.rows[position]!;
      return shown.map(({ column, index }): SlackDataTableCell => {
        const { text } = cells[index]!;
        const value = values.get(row)?.[valueIndex.get(column.id) ?? -1];
        return typeof value === 'number' && Number.isFinite(value)
          ? { type: 'raw_number', value, text }
          : raw(text);
      });
    });
  const rowHeader = shown.findIndex(
    ({ column }) => column.id === scene.rowHeader
  );
  return {
    type: 'data_table' as const,
    caption: scene.title ?? scene.summary,
    rows: [shown.map(({ column }) => raw(column.label)), ...body],
    page_size: Math.min(
      scene.paging?.pageSize ?? body.length,
      SLACK_LIMITS.dataTablePageSize
    ),
    ...(rowHeader >= 0 && { row_header_column_index: rowHeader }),
  };
};

/**
 * A table Scene as Slack blocks: its summary, description and notes as paragraphs, then its strings in starting order, without empty columns, then its link.
 * With `dataTable`, the rows are a `data_table` carrying a `table` cut to Slack's caps as its fallback, unless a column has a footer, which a `data_table` cannot hold; otherwise they are a whole `table`, which the envelope turns into rich text past Slack's caps.
 */
export const tableSceneToSlack = (
  scene: TableScene,
  baseUrl: string | undefined,
  { dataTable }: { dataTable: boolean }
): SlackBlock[] => {
  const columnCap = dataTable ? SLACK_LIMITS.tableColumns : Infinity;
  const rowCap = dataTable ? SLACK_LIMITS.tableRows : Infinity;
  const shown: ShownColumn[] = scene.columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => !column.empty)
    .slice(0, columnCap);
  const paragraphs = [
    ...[scene.summary, ...described(scene)].map((text) => ({ text })),
    ...sceneNotes(scene).map((text) => ({ text, style: { italic: true } })),
  ];
  // Rich text, which the envelope splits past a section's limit rather than cutting.
  const blocks: SlackBlock[] = [
    {
      type: 'rich_text',
      elements: paragraphs.map((paragraph, index): SlackRichTextSection => ({
        type: 'rich_text_section',
        elements: [
          { type: 'text', ...paragraph },
          ...(index < paragraphs.length - 1
            ? [{ type: 'text' as const, text: '\n' }]
            : []),
        ],
      })),
    },
  ];
  if (shown.length > 0 && scene.rows.length > 0) {
    const footer = shown.some(({ column }) => column.footer !== undefined);
    const body = scene.order
      .slice(0, rowCap - 1 - (footer ? 1 : 0))
      .map((position) =>
        shown.map(({ index }) => scene.rows[position]!.cells[index]!.text)
      );
    const table: SlackBlock = {
      type: 'table',
      rows: [
        shown.map(({ column }) => column.label),
        ...body,
        ...(footer ? [shown.map(({ column }) => column.footer ?? '')] : []),
      ].map((row) => row.map((text) => ({ type: 'raw_text' as const, text }))),
      column_settings: shown.map(({ column }) => ({
        align: column.alignment,
        is_wrapped: true,
      })),
    };
    blocks.push(
      dataTable && !footer
        ? slackWithFallback(dataTableOf(scene, shown), [table])
        : table
    );
  }
  const target = scene.interactions.link;
  if (target) {
    blocks.push({
      type: 'context',
      elements: [
        { type: 'mrkdwn', text: link(target.href, target.label, baseUrl) },
      ],
    });
  }
  return blocks;
};
