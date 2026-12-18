---
navigation_title: dataTable
description: Rows and columns to read exactly, as Lens's data table and Discover sessions draw them.
---

# `dataTable`

Rows and columns to read exactly, on the [chart core](core.md). Lens data tables and Discover sessions materialize into it. Each row of `data` is one table row.

| Field                      | What it is                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columns`                  | The columns shown, in order: `column`, `alignment?`, `width?`, `decoration?`, `summary?`. Absent means every data column in data order                                                                                                                                                                      |
| `columns[].width`          | Pixels at the drawn width. Columns without one share what the set widths leave, each at least `CHARTS_THEME.table.minColumnWidth` (100, as EUI's data grid). When the columns are wider than the table, each keeps its width and the table is clipped on the right, as a static drawing of Kibana's grid is |
| `columns[].decoration`     | `{ kind: 'text' \| 'background' \| 'badge', colors }`, colored by value range (`bands`) or cell value (`byKey`); or `{ kind: 'bar', color?, colors?, min?, max?, baseline? }`                                                                                                                               |
| `columns[].summary`        | A footer: `kind` (`sum`, `avg`, `count`, `min`, `max`) and `label?`                                                                                                                                                                                                                                         |
| `pageSize`                 | Rows per page. Absent means one page                                                                                                                                                                                                                                                                        |
| `density`                  | `compact`, `default` or `expanded`                                                                                                                                                                                                                                                                          |
| `interactions`, `emphasis` | Selectable `cell`s, a link, the starting `initial.sort`, and static highlights: [Interactions](interactions.md)                                                                                                                                                                                             |

## Example

The fewest fields that validate and draw, every data column in data order:

<!-- node-example -->

```ts
import type { DataTableNode } from '@elastic/isomer-primitives-charts/schema';

const hosts: DataTableNode = {
  type: 'dataTable',
  data: {
    columns: [
      { id: 'host', label: 'host.name', type: 'string', role: 'dimension' },
      {
        id: 'count',
        label: 'Count of records',
        type: 'number',
        role: 'metric',
      },
    ],
    rows: [
      ['web-01', 4120],
      ['web-02', 6310],
    ],
  },
};
```

A typical panel, a titled table with a total in the footer, bars in one column, selectable cells, and rows that start sorted by count:

<!-- node-example -->

```ts
import type { DataTableNode } from '@elastic/isomer-primitives-charts/schema';

const topHosts: DataTableNode = {
  type: 'dataTable',
  title: 'Top hosts',
  data: {
    columns: [
      { id: 'host', label: 'host.name', type: 'string', role: 'dimension' },
      {
        id: 'count',
        label: 'Count of records',
        type: 'number',
        role: 'metric',
      },
      {
        id: 'bytes',
        label: 'Sum of bytes',
        type: 'number',
        role: 'metric',
        format: { kind: 'bytes', maximumFractionDigits: 1 },
      },
    ],
    rows: [
      ['web-01', 4120, 81920000],
      ['web-02', 6310, 120400000],
      ['db-01', 1904, 9830400],
    ],
  },
  columns: [
    { column: 'host' },
    { column: 'count', summary: { kind: 'sum' } },
    { column: 'bytes', decoration: { kind: 'bar' } },
  ],
  interactions: {
    select: ['cell'],
    initial: { sort: { column: 'count', direction: 'desc' } },
  },
};
```

Rules:

- Every column reference names a column in `data.columns`.
- Each data column is listed in `columns` at most once.
- A `bar` decoration and a `summary` need a `number` column.
- A `byKey` key is a cell value as a string with each `\` and `:` preceded by `\`, as the [chart core](core.md) encodes a key part; a missing, blank or multivalue cell is never colored. A number inside a band takes the band's color first.
- Emphasis rows are indexes into `data.rows`.

## How it resolves

The Scene's `kind` is `table`. Expected values come from Lens's datatable and Kibana's field formats:

- **Column `role`** sets the row header: the first `dimension` shown. Only `dimension` cells are selectable, as `cell`.
- **Empty cells:** a missing value is `-`, titled `(null)`; an empty string is `(blank)`. Both are drawn subdued (EUI `darkShade`) and never decorated. A column whose every cell is empty is flagged `empty`, so a renderer may hide it.
- **Alignment:** right for `number` columns and left for any other, unless set; a bar is never centered.
- **Decorations:** text on a colored cell or badge is EUI `textGhost` on a dark color and `textInk` on a light one, as Lens's `getContrastColor`, judging a translucent color after compositing over the row's background. A bar spans the column's lowest to highest value (or `min`–`max`), anchored at zero when every value is the same, filled from `baseline`; its default color is `euiColorVis2`.
- **Sorting:** every column's ascending and descending orders are in the Scene (`orders`), as `@kbn/sort-predicates` orders them: missing values last in both directions, strings by the text they show (their `display` string, else their formatted value), dates by time, multivalue cells element by element. `order` is the starting order.
- **Summary:** over every non-null value, arrays flattened; `count` uses the default number format, the others the column's; the label is Lens's ("Value count", "Sum", "Average", "Minimum", "Maximum"). With no value, an average, minimum or maximum is `-`.
- **Emphasis:** an emphasized row is filled with EUI `backgroundBasePrimary`.
- **Paging:** EUI's pager, "Rows per page: 10", then the pages as EUI's pagination lists them from the first page: the first five (`CHARTS_THEME.table.pagerWindow`), then the last, with "…" in place of two or more pages between and the page itself in place of one, so at most seven entries however many pages there are. The Scene holds those entries (`paging.pages`) and the `pageCount`, never a label per page. A table with no rows shows "No results found".

## Surfaces

No chart engine draws a table, so the pack does: its table renderer draws the title and description, the first page in the starting order as an HTML table, then each emphasis note, the same in the browser and on `snapshot`; the chart's link draws below it, as for every chart. The table is laid out as Lens's data grid: a shaded header, horizontal rules, the row header's cells as row headers, emphasized rows filled, the footer and the pager, whose entries are the Scene's `paging.pages`, the first page marked as current. Every color is the Scene's and every length is the pack theme's. Columns follow `width` on React, HTML and `snapshot` alike: a table whose every column sets one is exactly their sum wide, and one with unsized columns is at least the set widths plus `minColumnWidth` for each other column; past its container, it is clipped on the right. A host renderer that supports the `table` kind replaces it. Without a Scene `size`, the table is its title, description, header, first page, footer, pager and notes tall, and `snapshotHeight` reports that height plus any link line; with one, it draws the rows that fit. Text and Markdown write the summary and the table, footer row last, in `data` order. Slack gets the summary, description and notes as rich text, which the envelope splits rather than cuts, then a native `data_table` block, which Slack pages and sorts, rather than a picture, then the link. It holds the Scene's strings in the starting order, capped at Slack's 200 rows and 20 columns; a number cell also carries its value, so a column whose every cell is a number sorts as numbers, and one with a missing value sorts as text. Its caption is the title, else the summary; its page size is `pageSize`, else every row, at most 100; and its row header is the Scene's. It carries a `table` block of the same strings, capped at 100 rows, as its fallback, unless the host's `nativeFallback` is `summary` or `none`, which the envelope posts where Slack would reject the `data_table`: inside a grid section, which is a `container`, past the message's cell budget, or when the host renders with `nativeBlocks: false`. A table with a footer is that `table` from the start, since a `data_table` has no footer row and would sort one with the rest. Interactive sorting, paging and cell selection in the browser belong to the interactive renderers.

`dataTableExamples` covers a sorted table with an Other bucket, every decoration, missing, blank, multivalue and all-empty cells, paging with a summary, huge, tiny and negative values, chosen columns with pre-rendered values and provenance, set widths beside an unsized column, and no rows.
