/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../../pack';
import { INTERACTION_RULES } from '../../schema/events';
import { COLUMN_REF_RULE } from '../../schema/references';
import {
  expectRule,
  issuesOf,
  number,
  string,
} from '../../schema/rules.fixtures';
import { examples as dataTableExamples } from '../data_table/examples';

import { examples, tableServiceOwners } from './examples';
import { TABLE_RULES, type TableNode } from './schema';

const runtime = createIsomerRuntime({ packs: [chartsPack] });

const view = (node: PrimitiveNode): Composition => ({
  type: 'view',
  body: [node],
});

const example = (name: string) =>
  examples.find((entry) => entry.name === name)!.node;

/** A `table` of `rows` rows, each `row-<n>` beside its number. */
const long = (rows: number): TableNode => ({
  type: 'table',
  data: {
    columns: [
      { id: 'name', label: 'Name', type: 'string', role: 'dimension' },
      { id: 'n', label: 'N', type: 'number', role: 'metric' },
    ],
    rows: Array.from({ length: rows }, (_, row) => [`row-${row}`, row]),
  },
});

/** Every string a block list shows, in order. */
const slackTexts = (blocks: readonly unknown[]): string[] => {
  const texts: string[] = [];
  JSON.stringify(blocks, (key, value: unknown) => {
    if (key === 'text' && typeof value === 'string') {
      texts.push(value);
    }
    return value;
  });
  return texts;
};

const slackTables = (blocks: readonly unknown[]) =>
  blocks.filter((block) => (block as { type: string }).type === 'table') as {
    rows: { text: string }[][];
  }[];

describe('table schema', () => {
  const table = (overrides: Record<string, unknown> = {}) => ({
    type: 'table',
    data: { columns: [string('s'), number('v')], rows: [['a', 1]] },
    ...overrides,
  });

  it('accepts a table with no column settings', () => {
    expect(issuesOf('table', table())).toEqual([]);
  });

  it('rejects a column that names no data column', () => {
    expectRule(
      'table',
      table({ columns: [{ column: 'nope' }] }),
      COLUMN_REF_RULE,
      'columns.0.column'
    );
  });

  it('rejects a column listed twice', () => {
    expectRule(
      'table',
      table({ columns: [{ column: 's' }, { column: 's' }] }),
      TABLE_RULES.uniqueColumns,
      'columns.1.column'
    );
  });

  it('rejects an emphasis row past the data', () => {
    expectRule(
      'table',
      table({ emphasis: [{ rows: [3] }] }),
      INTERACTION_RULES.emphasisRows,
      'emphasis.0.rows.0'
    );
  });

  it.each([
    [
      'a decoration',
      { columns: [{ column: 'v', decoration: { kind: 'bar' } }] },
    ],
    ['a summary', { columns: [{ column: 'v', summary: { kind: 'sum' } }] }],
    ['paging', { pageSize: 10 }],
    ['selection', { interactions: { select: ['cell'] } }],
    [
      'a starting sort',
      {
        interactions: { initial: { sort: { column: 'v', direction: 'asc' } } },
      },
    ],
    ['sync', { interactions: { sync: { cursor: true } } }],
  ])('rejects %s, which only `dataTable` has', (_, overrides) => {
    expect(issuesOf('table', table(overrides))).not.toEqual([]);
    expect(
      issuesOf('dataTable', { ...table(overrides), type: 'dataTable' })
    ).toEqual([]);
  });

  it.each(dataTableExamples)(
    'takes the dataTable example "$name" once its interactive fields are gone',
    ({ node }) => {
      const {
        pageSize: _pageSize,
        interactions,
        columns,
        ...rest
      } = structuredClone(node);
      const link = interactions?.link;
      const plain = {
        ...rest,
        type: 'table',
        ...(columns && {
          columns: columns.map(
            ({ decoration: _decoration, summary: _summary, ...column }) =>
              column
          ),
        }),
        ...(link && { interactions: { link } }),
      };
      expect(runtime.validate(view(plain as PrimitiveNode)).errors).toEqual([]);
    }
  );
  it.each(examples)(
    'is a valid dataTable as "$name" once its type changes',
    ({ node }) => {
      expect(
        runtime.validate(view({ ...node, type: 'dataTable' })).errors
      ).toEqual([]);
    }
  );
});

describe('table on React', () => {
  const html = (node: TableNode) =>
    runtime.surfaces.html.render(view(node), { heading: false }).html;

  it('draws a plain, labelled table with column and row headers', () => {
    const markup = html(tableServiceOwners);
    expect(markup).toMatch(/<table aria-label="Service owners: 3 rows /);
    expect(markup.match(/<th[^>]*scope="col"/g)).toHaveLength(4);
    expect(markup.match(/<th[^>]*scope="row"[^>]*>[^<]*</g)).toEqual([
      expect.stringContaining('>checkout<'),
      expect.stringContaining('>search<'),
      expect.stringContaining('>login<'),
    ]);
  });

  it('draws every row in data order, with no pager, footer, bar or badge', () => {
    const markup = html(long(30));
    const rows = [...markup.matchAll(/<tr[^>]*data-row="(\d+)"/g)].map(
      ([, row]) => Number(row)
    );
    expect(rows).toEqual(Array.from({ length: 30 }, (_, row) => row));
    for (const part of ['data-part="pager"', '<tfoot', 'data-part="bar"']) {
      expect(markup).not.toContain(part);
    }
  });
});

describe('table on text surfaces', () => {
  it('writes Markdown as a GFM table in data order', () => {
    const markdown = runtime.surfaces.markdown.render(
      view(tableServiceOwners),
      { heading: false }
    );
    expect(markdown).toContain(
      [
        '| service.name | Team | Open incidents | Uptime |',
        '| - | - | - | - |',
        '| checkout | Payments | 2 | 99.91% |',
        '| search | Discovery | 0 | 99.99% |',
        '| login | Identity | 1 | 99.78% |',
      ].join('\n')
    );
  });

  it('sends Slack a native table of every row in data order', () => {
    const { blocks, assets } = runtime.surfaces.slack.render(
      view(tableServiceOwners),
      { heading: false, collectAssets: true }
    );
    expect(assets).toEqual([]);
    expect(
      slackTables(blocks).map(({ rows }) => rows.map(([first]) => first!.text))
    ).toEqual([['service.name', 'checkout', 'search', 'login']]);
  });

  it.each([
    ['columns', example('Wider than a Slack table')],
    ['rows', long(SLACK_LIMITS.tableRows + 20)],
  ])('sends Slack every cell as rich text past its table %s', (_, node) => {
    const { blocks } = runtime.surfaces.slack.render(view(node), {
      heading: false,
    });
    expect(slackTables(blocks)).toEqual([]);
    const shown = slackTexts(blocks).join('');
    const lastRow = node.data.rows.at(-1)!;
    for (const cell of lastRow) {
      expect(shown).toContain(String(cell));
    }
  });
});
