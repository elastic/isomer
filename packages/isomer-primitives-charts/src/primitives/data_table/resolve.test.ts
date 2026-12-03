/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Expected values come from Kibana: `@kbn/field-formats-common` (missing and
// blank text), `@kbn/sort-predicates` and its tests (orderings), Lens's
// datatable `summary.ts` and its tests, `utils.ts` (`getColumnAlignment`,
// `getProgressBarDomain`), `cell_value_helpers.tsx` (empty cells are never
// colored) and `getContrastColor` with EUI's `isColorDark`.

import { describe, expect, it } from 'vitest';

import type { ChartColumn } from '../../schema/data';
import { resolveChart } from '../resolve_chart';

import type { DataTableNode } from './schema';

const column = (
  id: string,
  type: ChartColumn['type'],
  role: ChartColumn['role'] = type === 'number' ? 'metric' : 'dimension'
): ChartColumn => ({ id, label: id, type, role });

const table = (
  columns: ChartColumn[],
  rows: DataTableNode['data']['rows'],
  extra: Partial<DataTableNode> = {}
): DataTableNode => ({
  type: 'dataTable',
  data: { columns, rows },
  ...extra,
});

const resolve = (
  node: DataTableNode,
  scheme: 'light' | 'dark' = 'light',
  locale?: string
) => resolveChart(node, { scheme, locale });

const background = (
  rows: DataTableNode['data']['rows'],
  byKey: Record<string, { light: string; dark: string }>,
  kind: 'background' | 'badge' = 'background'
) =>
  resolve(
    table([column('s', 'string')], rows, {
      columns: [{ column: 's', decoration: { kind, colors: { byKey } } }],
    })
  ).rows.map(({ cells }) => cells[0]!);

// More values than V8 takes as call arguments, within the pack's input budget.
const LONG_COLUMN = 250_000;

const ordered = (
  scene: ReturnType<typeof resolve>,
  positions: readonly number[],
  index = 0
) => positions.map((position) => scene.rows[position]!.cells[index]!.text);

describe('dataTable cells', () => {
  it('shows a missing value as a dash titled (null), and an empty string as (blank)', () => {
    const scene = resolve(
      table([column('s', 'string')], [[null], [''], ['x']])
    );
    const [missing, blank, value] = scene.rows.map(({ cells }) => cells[0]!);
    expect(missing).toMatchObject({
      text: '-',
      empty: 'missing',
      title: '(null)',
      color: '#5A6D8C',
    });
    expect(blank).toMatchObject({
      text: '(blank)',
      empty: 'blank',
      color: '#5A6D8C',
    });
    expect(value).toMatchObject({ text: 'x', color: '#384861' });
    expect(value?.empty).toBeUndefined();
  });

  it('flags a column whose every cell is empty', () => {
    const scene = resolve(
      table(
        [column('a', 'string'), column('b', 'number')],
        [
          ['x', null],
          ['y', null],
        ]
      )
    );
    expect(scene.columns.map(({ empty }) => empty)).toEqual([false, true]);
  });

  it('aligns numbers right and everything else left, and never centers a bar', () => {
    const scene = resolve(
      table(
        [
          column('s', 'string'),
          column('n', 'number'),
          column('d', 'date'),
          column('b', 'number'),
        ],
        [['a', 1, 0, 2]],
        {
          columns: [
            { column: 's' },
            { column: 'n' },
            { column: 'd' },
            { column: 'b', alignment: 'center', decoration: { kind: 'bar' } },
          ],
        }
      )
    );
    expect(scene.columns.map(({ alignment }) => alignment)).toEqual([
      'left',
      'right',
      'left',
      'right',
    ]);
  });

  it('heads rows with the first dimension shown', () => {
    const scene = resolve(
      table(
        [column('n', 'number'), column('a', 'string'), column('b', 'string')],
        [[1, 'x', 'y']],
        {
          columns: [{ column: 'n' }, { column: 'b' }, { column: 'a' }],
        }
      )
    );
    expect(scene.rowHeader).toBe('b');
  });

  it('never decorates an empty cell', () => {
    const scene = resolve(
      table([column('s', 'string')], [[null], ['']], {
        columns: [
          {
            column: 's',
            decoration: {
              kind: 'background',
              colors: {
                byKey: { null: { light: '#000000', dark: '#000000' } },
              },
            },
          },
        ],
      })
    );
    for (const { cells } of scene.rows) {
      expect(cells[0]?.background).toBeUndefined();
    }
  });

  it('looks a byKey color up by the escaped key part', () => {
    const scene = resolve(
      table([column('s', 'string')], [['a:b'], ['a']], {
        columns: [
          {
            column: 's',
            decoration: {
              kind: 'background',
              colors: {
                byKey: { 'a\\:b': { light: '#112233', dark: '#112233' } },
              },
            },
          },
        ],
      })
    );
    expect(scene.rows[0]?.cells[0]?.background).toBeDefined();
    expect(scene.rows[1]?.cells[0]?.background).toBeUndefined();
  });

  it('leaves a cell named like an Object member undecorated', () => {
    for (const cell of background([['constructor'], ['toString']], {})) {
      expect(cell.background).toBeUndefined();
    }
  });

  it.each(['background', 'badge'] as const)(
    'judges a translucent %s over the table background',
    (kind) => {
      const [cell] = background(
        [['clear']],
        { clear: { light: '#00000000', dark: '#00000000' } },
        kind
      );
      expect(cell?.color).toBe('#07101F');
    }
  );

  // Lens's `BadgeCell` (`cell_value_helpers.tsx`) styles the `EuiBadge` with
  // `getContrastColor(badgeColor, isDarkMode)` (`coloring/utils.ts`):
  // `euiColorTextInk`, #07101F in Borealis light and dark, on a light badge,
  // and `euiColorTextGhost` on a dark one. The grid cell around the badge
  // keeps `euiTextColor`, which a badge cell's `color` does not describe.
  it.each(['light', 'dark'] as const)(
    'writes a %s scheme badge in Lens’s badge text, not the grid’s',
    (scheme) => {
      const scene = resolve(
        table([column('s', 'string')], [['light'], ['dark']], {
          columns: [
            {
              column: 's',
              decoration: {
                kind: 'badge',
                colors: {
                  byKey: {
                    light: { light: '#A6EDEA', dark: '#A6EDEA' },
                    dark: { light: '#1750BA', dark: '#1750BA' },
                  },
                },
              },
            },
          ],
        }),
        scheme
      );
      expect(
        scene.rows.map(({ cells }) => [cells[0]!.badge, cells[0]!.color])
      ).toEqual([
        ['#A6EDEA', '#07101F'],
        ['#1750BA', '#FFFFFF'],
      ]);
    }
  );

  it('fills emphasized rows with EUI backgroundBasePrimary', () => {
    const node = table([column('s', 'string')], [['a'], ['b']], {
      emphasis: [{ rows: [1] }],
    });
    expect(resolve(node).emphasisBackground).toBe('#F1F6FF');
    expect(resolve(node, 'dark').emphasisBackground).toBe('#0A2342');
    expect(resolve(node).rows.map(({ emphasis }) => emphasis)).toEqual([
      undefined,
      '',
    ]);
  });

  it('puts textGhost on a dark cell and textInk on a light one', () => {
    const scene = resolve(
      table([column('s', 'string')], [['dark'], ['light']], {
        columns: [
          {
            column: 's',
            decoration: {
              kind: 'background',
              colors: {
                byKey: {
                  dark: { light: '#1750BA', dark: '#1750BA' },
                  light: { light: '#FCD883', dark: '#FCD883' },
                },
              },
            },
          },
        ],
      })
    );
    expect(
      scene.rows.map(({ cells }) => [cells[0]!.background, cells[0]!.color])
    ).toEqual([
      ['#1750BA', '#FFFFFF'],
      ['#FCD883', '#07101F'],
    ]);
  });
});

describe('dataTable bars', () => {
  const bars = (rows: number[], decoration: Record<string, number> = {}) =>
    resolve(
      table(
        [column('n', 'number')],
        rows.map((value) => [value]),
        {
          columns: [
            { column: 'n', decoration: { kind: 'bar', ...decoration } },
          ],
        }
      )
    ).rows.map(({ cells }) => cells[0]!.bar);

  it('spans the column’s lowest to highest value, growing from 0', () => {
    expect(bars([0, 50, 100]).map((bar) => [bar?.from, bar?.to])).toEqual([
      [0, 0],
      [0, 0.5],
      [0, 1],
    ]);
  });

  it('anchors a constant positive column at zero', () => {
    expect(bars([5, 5]).map((bar) => bar?.to)).toEqual([1, 1]);
  });

  it('swaps an inverted custom range', () => {
    expect(bars([5], { min: 10, max: 0 })[0]).toMatchObject({
      from: 0,
      to: 0.5,
    });
  });

  it('uses euiColorVis2 when the column sets no color', () => {
    expect(bars([1])[0]?.color).toBe('#61A2FF');
  });

  it('widens equal custom bounds too large to add one to', () => {
    const [bar] = bars([1e20], { min: 1e20, max: 1e20 });
    for (const end of [bar?.from, bar?.to]) {
      expect(Number.isFinite(end)).toBe(true);
      expect(end).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(1);
    }
  });

  it('draws no bar on a column whose range passes the largest double', () => {
    const scene = resolve(
      table([column('n', 'number')], [[-1e308], [1e308]], {
        columns: [{ column: 'n', decoration: { kind: 'bar' } }],
      })
    );
    expect(JSON.parse(JSON.stringify(scene))).toEqual(scene);
    expect(scene.rows.map(({ cells }) => cells[0]?.bar)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('spans a column longer than a call takes arguments', () => {
    const values = Array.from({ length: LONG_COLUMN }, (_, i) => i);
    const scene = resolve(
      table(
        [column('n', 'number')],
        values.map((value) => [value]),
        {
          columns: [
            {
              column: 'n',
              decoration: { kind: 'bar' },
              summary: { kind: 'max', label: '' },
            },
          ],
        }
      )
    );
    expect(scene.rows[LONG_COLUMN - 1]?.cells[0]?.bar?.to).toBe(1);
    expect(scene.columns[0]?.footer).toBe('249,999');
  }, 30_000);
});

describe('dataTable sorting', () => {
  it('orders strings and puts missing values last in both directions', () => {
    const scene = resolve(
      table(
        [column('a', 'string')],
        [['d'], [null], ['12'], ['a'], ['c'], ['b']]
      )
    );
    expect(ordered(scene, scene.orders.a!.asc)).toEqual([
      '12',
      'a',
      'b',
      'c',
      'd',
      '-',
    ]);
    expect(ordered(scene, scene.orders.a!.desc)).toEqual([
      'd',
      'c',
      'b',
      'a',
      '12',
      '-',
    ]);
  });

  it('orders dates, including ISO strings and arrays', () => {
    const now = Date.UTC(2026, 0, 1);
    const scene = resolve(
      table(
        [{ ...column('d', 'date'), multivalue: true }],
        [[now], [[0, now]], [[0]], [now - 150000]]
      )
    );
    expect(scene.orders.d!.asc).toEqual([2, 1, 3, 0]);
    expect(scene.orders.d!.desc).toEqual([0, 3, 1, 2]);
  });

  it('orders strings by the display text they show', () => {
    const node = table([column('s', 'string')], [['a'], ['b'], ['c']]);
    const scene = resolve({
      ...node,
      data: { ...node.data, display: { s: ['x', 'z', 'y'] } },
    });
    expect(scene.orders.s).toEqual({ asc: [0, 2, 1], desc: [1, 2, 0] });
  });

  it('keeps a missing cell last in either direction, whatever display text it has', () => {
    const node = table([column('s', 'string')], [[null], ['z']]);
    const scene = resolve({
      ...node,
      data: { ...node.data, display: { s: ['(null)', 'z'] } },
    });
    expect(scene.orders.s).toEqual({ asc: [1, 0], desc: [1, 0] });
  });

  it('keeps a column named __proto__ as its own order through JSON', () => {
    const scene = resolve(table([column('__proto__', 'number')], [[2], [1]]));
    expect(Object.hasOwn(scene.orders, '__proto__')).toBe(true);
    const shipped = JSON.parse(JSON.stringify(scene)) as typeof scene;
    expect(Object.hasOwn(shipped.orders, '__proto__')).toBe(true);
    expect(shipped.orders['__proto__']).toEqual({ asc: [1, 0], desc: [0, 1] });
  });

  it('sorts a column’s orders on first read, and only that column', () => {
    const scene = resolve(
      table(
        [column('a', 'number'), column('b', 'number')],
        [
          [2, 1],
          [1, 2],
        ]
      )
    );
    const isLazy = (id: string) =>
      Object.getOwnPropertyDescriptor(scene.orders, id)?.get !== undefined;
    expect([isLazy('a'), isLazy('b')]).toEqual([true, true]);
    expect(scene.orders.a).toEqual({ asc: [1, 0], desc: [0, 1] });
    expect([isLazy('a'), isLazy('b')]).toEqual([false, true]);
    expect(Object.keys(scene.orders)).toEqual(['a', 'b']);
  });

  it('sorts only the starting column for an initial sort', () => {
    const scene = resolve(
      table(
        [column('a', 'number'), column('b', 'number')],
        [
          [2, 1],
          [1, 2],
        ],
        {
          interactions: {
            initial: { sort: { column: 'a', direction: 'asc' } },
          },
        }
      )
    );
    expect(scene.order).toEqual([1, 0]);
    const lazy = (id: string) =>
      Object.getOwnPropertyDescriptor(scene.orders, id)?.get !== undefined;
    expect([lazy('a'), lazy('b')]).toEqual([false, true]);
  });

  it('sorts the rows the Scene resolved, whatever the node holds when a column is first read', () => {
    const node = table([column('a', 'number')], [[2], [1]]);
    const scene = resolve(node);
    node.data.rows.push([0]);
    node.data.rows[0]![0] = 9;
    expect(scene.orders.a).toEqual({ asc: [1, 0], desc: [0, 1] });
  });

  it('starts in the persisted sort', () => {
    const scene = resolve(
      table([column('n', 'number')], [[2], [3], [1]], {
        interactions: { initial: { sort: { column: 'n', direction: 'desc' } } },
      })
    );
    expect(scene.order).toEqual([1, 0, 2]);
  });
});

describe('dataTable summary row', () => {
  const footer = (
    summary: NonNullable<DataTableNode['columns']>[number]['summary'],
    rows: DataTableNode['data']['rows'],
    locale?: string
  ) =>
    resolve(
      table(
        [
          {
            ...column('n', 'number'),
            format: {
              kind: 'number',
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            },
            multivalue: true,
          },
        ],
        rows,
        {
          columns: [{ column: 'n', summary }],
        }
      ),
      'light',
      locale
    ).columns[0]?.footer;

  it.each(['avg', 'sum', 'min', 'max'] as const)(
    'formats %s with the column’s format',
    (kind) => {
      expect(footer({ kind, label: '' }, [[45]])).toBe('45.00');
    }
  );

  it('counts non-null values, arrays flattened, without the column’s format', () => {
    expect(footer({ kind: 'count', label: '' }, [[45], [null]])).toBe('1');
    expect(footer({ kind: 'count', label: '' }, [[[45, 90]]])).toBe('2');
  });

  it('prefixes the default label', () => {
    expect(footer({ kind: 'count' }, [[1]])).toBe('Value count: 1');
  });

  it('leaves out nulls inside multivalue cells', () => {
    const rows = [[[10, null, 20]]];
    expect(footer({ kind: 'count', label: '' }, rows)).toBe('2');
    expect(footer({ kind: 'avg', label: '' }, rows)).toBe('15.00');
    expect(footer({ kind: 'min', label: '' }, rows)).toBe('10.00');
  });

  it.each(['avg', 'min', 'max'] as const)(
    'shows %s of no value as a dash',
    (kind) => {
      expect(footer({ kind }, [[null]])).toMatch(/: -$/);
      expect(footer({ kind, label: '' }, [])).toBe('-');
    }
  );

  it('sums and counts no value as zero', () => {
    expect(footer({ kind: 'sum', label: '' }, [[null]])).toBe('0.00');
    expect(footer({ kind: 'count', label: '' }, [])).toBe('0');
  });

  it('formats in the locale the table resolves for', () => {
    expect(footer({ kind: 'sum', label: '' }, [[1234.5]], 'de')).toBe(
      '1.234,50'
    );
  });
});

describe('dataTable text', () => {
  it('ends the text surfaces’ table with the footer row', () => {
    const scene = resolve(
      table(
        [
          column('host', 'string'),
          column('n', 'number'),
          column('e', 'string'),
        ],
        [
          ['a', 2, null],
          ['b', 3, null],
        ],
        {
          columns: [
            { column: 'host' },
            { column: 'n', summary: { kind: 'sum' } },
            { column: 'e' },
          ],
        }
      )
    );
    expect(scene.table.footer).toEqual(['', 'Sum: 5', '']);
  });
});

describe('dataTable selection', () => {
  it('offers dimension cells only, with their raw value', () => {
    const scene = resolve(
      table(
        [column('host', 'string'), column('n', 'number')],
        [['web-01', 3]],
        {
          interactions: { select: ['cell'] },
        }
      )
    );
    const [host, n] = scene.rows[0]!.cells;
    expect(host?.selection).toEqual({
      target: 'cell',
      rows: [0],
      columns: ['host'],
      values: { host: 'web-01' },
      description: 'host: web-01',
    });
    expect(n?.selection).toBeUndefined();
  });

  it('pages with EUI’s pager text', () => {
    const scene = resolve(
      table(
        [column('n', 'number')],
        Array.from({ length: 21 }, (_, i) => [i]),
        { pageSize: 10 }
      )
    );
    expect(scene.paging).toEqual({
      pageSize: 10,
      pageCount: 3,
      rowsPerPage: 'Rows per page: 10',
      pages: [
        { label: '1', page: 0 },
        { label: '2', page: 1 },
        { label: '3', page: 2 },
      ],
    });
  });

  // EUI's `EuiPagination`: five pages from the first, then the last, with an
  // ellipsis for two or more pages between and the page itself for one.
  it.each([
    [1, ['1']],
    [5, ['1', '2', '3', '4', '5']],
    [6, ['1', '2', '3', '4', '5', '6']],
    [7, ['1', '2', '3', '4', '5', '6', '7']],
    [8, ['1', '2', '3', '4', '5', '…', '8']],
    [10_000, ['1', '2', '3', '4', '5', '…', '10000']],
  ])('lists a bounded pager for %i pages', (pageCount, labels) => {
    const { paging } = resolve(
      table(
        [column('n', 'number')],
        Array.from({ length: pageCount * 10 }, (_, i) => [i]),
        { pageSize: 10 }
      )
    );
    expect(paging?.pageCount).toBe(pageCount);
    expect(paging?.pages.map(({ label }) => label)).toEqual(labels);
    expect(paging?.pages.map(({ page }) => page)).toEqual(
      labels.map((label) => (label === '…' ? undefined : Number(label) - 1))
    );
  });
});

describe('dataTable locale', () => {
  it('sorts strings in English for a malformed locale', () => {
    const scene = resolve(
      table([column('host', 'string')], [['b'], ['A'], ['a']]),
      'light',
      'en_US'
    );
    expect(scene.kind === 'table' && scene.orders.host?.asc).toEqual([2, 1, 0]);
  });
});
