---
navigation_title: table
description: A few rows and columns shown as they are, the plain counterpart of dataTable.
---

# `table`

A few rows and columns shown as they are, on the [chart core](core.md): every row in `data` order, with nothing to sort, page or decorate. It is the plain counterpart of [`dataTable`](data-table.md): pick `table` for a few rows to show as they are, and `dataTable` for rows to explore. Its fields are a subset of `dataTable`'s, so a `table` node is a valid `dataTable` once its `type` changes, and a `dataTable` without the fields below is a valid `table`.

| Field          | What it is                                                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `columns`      | The columns shown, in order: `column`, `alignment?`, `width?`, as `dataTable`'s. Absent means every data column in data order |
| `density`      | `compact`, `default` or `expanded`                                                                                            |
| `interactions` | A static `link` only: a table offers nothing to select                                                                        |
| `emphasis`     | Static highlights: [Interactions](interactions.md)                                                                            |

`dataTable`'s `columns[].decoration`, `columns[].summary`, `pageSize`, `interactions.select`, `interactions.sync` and `interactions.initial.sort` are not fields of `table`, and a node that sets one does not validate.

## Example

The fewest fields that validate and draw, every data column in data order:

<!-- node-example -->

```ts
import type { TableNode } from '@elastic/isomer-primitives-charts/schema';

const owners: TableNode = {
  type: 'table',
  data: {
    columns: [
      {
        id: 'service',
        label: 'service.name',
        type: 'string',
        role: 'dimension',
      },
      { id: 'team', label: 'Team', type: 'string', role: 'dimension' },
    ],
    rows: [
      ['checkout', 'Payments'],
      ['search', 'Discovery'],
    ],
  },
};
```

A titled table with chosen columns, a set width, compact rows and a link:

<!-- node-example -->

```ts
import type { TableNode } from '@elastic/isomer-primitives-charts/schema';

const topUrls: TableNode = {
  type: 'table',
  title: 'Top URLs',
  data: {
    columns: [
      { id: 'url', label: 'url.full', type: 'string', role: 'dimension' },
      {
        id: 'count',
        label: 'Count of records',
        type: 'number',
        role: 'metric',
      },
      {
        id: 'agent',
        label: 'Top user agent',
        type: 'string',
        role: 'dimension',
      },
    ],
    rows: [
      ['/downloads/beats/metricbeat', 1203, 'Mozilla/5.0'],
      ['/guide/en/kibana', 970, 'curl/8.4.0'],
    ],
  },
  columns: [{ column: 'url', width: 220 }, { column: 'count' }],
  density: 'compact',
  interactions: {
    link: {
      href: 'https://kibana.example.com/app/discover',
      label: 'Open in Discover',
    },
  },
};
```

Rules:

- Every column reference names a column in `data.columns`.
- Each data column is listed in `columns` at most once.
- Emphasis rows are indexes into `data.rows`.

## How it resolves

It resolves as a `dataTable` with none of the fields above does ([how a table resolves](data-table.md#how-it-resolves)): the Scene's `kind` is `table`, its `order` is `data` order, and it has no `sort`, `paging`, column footer, decorated cell or selection. The row header, empty cells, alignment and emphasis follow `dataTable`'s rules.

## Surfaces

The pack's table renderer draws it as it draws a `dataTable` ([surfaces](data-table.md#surfaces)): the title and description, every row in `data` order as an HTML table with a shaded header, horizontal rules and the row header's cells as row headers, then each emphasis note, the same in the browser and on `snapshot`, with every color the Scene's and every length the pack theme's. Text and Markdown write the summary and the table in `data` order. Slack gets the summary, description and notes as rich text, then a native `table` block of every row in `data` order, then the link. A table past Slack's 100 rows or 20 columns is not cut: the envelope sends it as rich text holding every cell.

`tableExamples` covers a few rows as they are, missing, blank, multivalue and all-empty cells, chosen columns with a set width and alignment, compact rows, pre-rendered values, emphasis and a link, more columns than a Slack table holds, and no rows.
