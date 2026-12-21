/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { continuousScaleOf, coordinateOf } from '../../coordinates';
import { DEFAULT_FORMATS, toEpoch } from '../../format';
import {
  createResolution,
  describe,
  keyPart,
  NO_RESULTS,
  type Resolution,
  type ResolveChartOptions,
  resolveInteractions,
  sceneBase,
  titled,
  toNumber,
} from '../../resolve';
import {
  bucketWidth,
  type SceneColor,
  type SceneInteractions,
  type SceneSelection,
} from '../../scene';
import type { Cell, ChartColumn, PortableFormat } from '../../schema';
import { categoricalColor, keyColor, resolveColor, textOn } from '../../theme';

import {
  annotationsOf,
  legendAnnotationsOf,
  referenceLinesOf,
} from './annotations';
import { xAxisOf, yAxisOf } from './axes';
import type {
  SceneLegendItem,
  XyCategory,
  XyMark,
  XyScene,
  XySceneLayer,
  XySeries,
} from './scene';
import type { XyChartNode } from './schema';
import { legendStatistics, type XExtent } from './statistics';
import { missingCategoriesOf, summarize } from './summary';

type DataLayer = Extract<XyChartNode['layers'][number], { kind: 'data' }>;
type XScale = 'ordinal' | 'time' | 'linear';
export type YAxisId = 'y' | 'y2';

// Style for nodes that state none.
const DEFAULTS = {
  areaOpacity: 0.3,
  areaFill: 'gradient',
  barMinimumHeight: 1,
} as const;

const rowsOf = (layer: DataLayer, total: number): number[] => {
  const [start, end] = layer.rows ?? [0, total];
  return Array.from(
    { length: Math.max(0, Math.min(end, total) - start) },
    (_, index) => start + index
  );
};

/** The x column every data layer shares, read on the x axis's scale. */
interface XDimension {
  readonly id: string | undefined;
  readonly column: ChartColumn | undefined;
  readonly scale: XScale;
  readonly format: PortableFormat;
  /** The interval the node states for a continuous axis. */
  readonly interval: number | undefined;
  readonly text: (row: number) => string;
  /** A row's position: its identity on an ordinal axis, else its coordinate, or `NaN` when missing. */
  readonly of: (row: number) => number | string;
}

/** A y column a data layer states, whether or not its rows produce a series. */
export interface YEntry {
  readonly layer: DataLayer;
  readonly layerIndex: number;
  readonly yIndex: number;
  readonly column: string;
  readonly axis: YAxisId;
}

/** What every step of {@link resolveXy} reads. */
export interface XyContext {
  readonly node: XyChartNode;
  readonly resolution: Resolution;
  readonly horizontal: boolean;
  readonly dataLayers: readonly { layer: DataLayer; index: number }[];
  readonly x: XDimension;
  readonly yEntries: readonly YEntry[];
  readonly hidden: ReadonlySet<string>;
  readonly interactions: SceneInteractions;
  readonly offers: (target: SceneSelection['target']) => boolean;
}

interface SeriesDraft {
  key: string;
  label: string;
  layerIndex: number;
  yIndex: number;
  layer: DataLayer;
  yColumn: string;
  axis: YAxisId;
  split?: { column: string; label: string; cell: Cell; text: string };
  rows: number[];
}

/** A series as drawn, with the description its series and legend selections read. */
export interface ResolvedSeries {
  readonly draft: SeriesDraft;
  readonly description: string;
  readonly series: XySeries;
}

const xDimensionOf = (
  node: XyChartNode,
  resolution: Resolution,
  firstLayer: DataLayer | undefined
): XDimension => {
  const { data } = resolution;
  const id = firstLayer?.x;
  const column = id === undefined ? undefined : resolution.column(id);
  const scale: XScale = (() => {
    const stated =
      node.axes?.x?.scale ??
      (column === undefined ? undefined : continuousScaleOf(column.type));
    return stated === 'temporal' ? 'time' : (stated ?? 'ordinal');
  })();
  const columnFormat =
    id === undefined ? DEFAULT_FORMATS.number : resolution.format(id);
  // A time axis over a column with no format of its own prints dates.
  const format: PortableFormat =
    scale === 'time' && column?.format === undefined
      ? DEFAULT_FORMATS.date
      : columnFormat;
  return {
    id,
    column,
    scale,
    format,
    interval: scale === 'ordinal' ? undefined : node.axes?.x?.interval,
    text: (row) =>
      id === undefined
        ? ''
        : (data.display?.[id]?.[row] ??
          resolution.formatAs(resolution.cell(id, row), format)),
    of: (row) => {
      if (id === undefined) {
        return scale === 'ordinal' ? '' : 0;
      }
      if (scale === 'ordinal') {
        return resolution.identity(id, row);
      }
      const cell = resolution.cell(id, row);
      const coordinate = coordinateOf(
        cell,
        scale === 'time' ? 'temporal' : 'linear'
      );
      if (coordinate === undefined && cell !== null) {
        throw new RangeError(
          `Cannot resolve x column "${id}" on a ${scale} axis.`
        );
      }
      return coordinate ?? Number.NaN;
    },
  };
};

const xyContext = (
  node: XyChartNode,
  options: ResolveChartOptions
): XyContext => {
  const resolution = createResolution(node.data, options);
  const interactions = resolveInteractions(node);
  const dataLayers = node.layers
    .map((layer, index) => ({ layer, index }))
    .filter(
      (entry): entry is { layer: DataLayer; index: number } =>
        entry.layer.kind === 'data'
    );
  return {
    node,
    resolution,
    horizontal: node.orientation === 'horizontal',
    dataLayers,
    x: xDimensionOf(node, resolution, dataLayers[0]?.layer),
    yEntries: dataLayers.flatMap(({ layer, index }) =>
      layer.y.map(({ column, axis }, yIndex) => ({
        layer,
        layerIndex: index,
        yIndex,
        column,
        axis: axis ?? 'y',
      }))
    ),
    hidden: new Set(node.interactions?.initial?.hiddenSeries ?? []),
    interactions,
    offers: (target) => interactions.select.includes(target),
  };
};

/** Series, in layer order, then y column, then split value by first appearance. */
const draftSeries = ({ resolution, dataLayers }: XyContext): SeriesDraft[] => {
  const drafts: SeriesDraft[] = [];
  const splitLayers = dataLayers.filter(
    ({ layer }) => layer.splitBy !== undefined
  ).length;
  for (const { layer, index } of dataLayers) {
    const rows = rowsOf(layer, resolution.data.rows.length);
    const namesY = layer.y.length > 1 || splitLayers > 1;
    for (const [yIndex, y] of layer.y.entries()) {
      const yColumn = resolution.column(y.column);
      if (layer.splitBy === undefined) {
        drafts.push({
          key: keyPart(y.column),
          label: yColumn.label,
          layerIndex: index,
          yIndex,
          layer,
          yColumn: y.column,
          axis: y.axis ?? 'y',
          rows,
        });
        continue;
      }
      const splitId = layer.splitBy;
      const groups = new Map<string, number[]>();
      for (const row of rows) {
        const key = resolution.identity(splitId, row);
        const group = groups.get(key) ?? [];
        group.push(row);
        groups.set(key, group);
      }
      for (const groupRows of groups.values()) {
        const first = groupRows[0]!;
        const value = keyPart(resolution.cell(splitId, first));
        const text = resolution.text(splitId, first);
        drafts.push({
          key: namesY ? `${keyPart(y.column)}:${value}` : value,
          label: namesY ? `${text} - ${yColumn.label}` : text,
          layerIndex: index,
          yIndex,
          layer,
          yColumn: y.column,
          axis: y.axis ?? 'y',
          split: {
            column: splitId,
            label: resolution.column(splitId).label,
            cell: resolution.cell(splitId, first),
            text,
          },
          rows: groupRows,
        });
      }
    }
  }
  return drafts;
};

/** Every x position a series has data at, in axis order; ordinal ones in row order. Each lists every row at its x. */
const resolveCategories = (
  { resolution, x, offers }: XyContext,
  drafts: readonly SeriesDraft[]
) => {
  const categoryRows = new Map<number | string, Set<number>>();
  for (const draft of drafts) {
    for (const row of draft.rows) {
      const at = x.of(row);
      if (typeof at === 'number' && Number.isNaN(at)) {
        continue;
      }
      const rows = categoryRows.get(at) ?? new Set<number>();
      rows.add(row);
      categoryRows.set(at, rows);
    }
  }
  const firstRows = new Map(
    [...categoryRows].map(([at, rows]) => [
      at,
      [...rows].reduce((first, row) => Math.min(first, row), Infinity),
    ])
  );
  const keys = [...categoryRows.keys()].sort((a, b) =>
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : firstRows.get(a)! - firstRows.get(b)!
  );
  const selectionOf = (rows: number[]): SceneSelection | undefined => {
    const { id, column } = x;
    if (!offers('category') || id === undefined || column === undefined) {
      return undefined;
    }
    const value = resolution.cell(id, rows[0]!);
    const identity = resolution.identity(id, rows[0]!);
    // Rows at one instant can hold ISO date-times with different offsets.
    return rows.every((row) => resolution.identity(id, row) === identity)
      ? {
          target: 'category',
          rows,
          columns: [id],
          values: { [id]: value },
          description: describe([[column.label, x.text(rows[0]!)]]),
        }
      : undefined;
  };
  const categories: XyCategory[] = keys.map((at) => {
    const rows = [...(categoryRows.get(at) ?? [])].sort((a, b) => a - b);
    const selection = selectionOf(rows);
    return {
      x: at,
      label: x.text(rows[0]!),
      ...(selection ? { selection } : {}),
    };
  });
  return {
    categories,
    order: new Map(keys.map((key, index) => [key, index])),
    numericXs: keys.filter((at): at is number => typeof at === 'number'),
  };
};

/** Whether a mark at `x` on the layer at `layerIndex` falls in a partial bucket. */
const partialBucketOf = (
  { node, resolution, dataLayers, x }: XyContext,
  numericXs: readonly number[]
): ((at: number | string, layerIndex: number) => boolean) => {
  // Each layer's bucket width, which decides whether a mark's bucket crosses the queried range's end.
  const intervals = new Map(
    dataLayers.map(({ layer, index }) => {
      const xs = new Set(rowsOf(layer, resolution.data.rows.length).map(x.of));
      return [
        index,
        bucketWidth(
          numericXs.filter((at) => xs.has(at)),
          x.interval
        ),
      ] as const;
    })
  );
  const range = node.style?.partialBuckets
    ? [
        toEpoch(node.style.partialBuckets.from),
        toEpoch(node.style.partialBuckets.to),
      ]
    : undefined;
  return (at, layerIndex) =>
    range !== undefined &&
    typeof at === 'number' &&
    ((range[0] !== undefined && at < range[0]) ||
      (range[1] !== undefined &&
        at + (intervals.get(layerIndex) ?? 0) > range[1]));
};

const colorOf = (
  { node, resolution }: XyContext,
  draft: SeriesDraft,
  index: number
): SceneColor => {
  const byKey = keyColor(node.colors?.byKey, draft.key, resolution.scheme);
  if (byKey) {
    return byKey;
  }
  const own = draft.layer.y[draft.yIndex]?.color;
  if (own && !draft.split) {
    return resolveColor(own, resolution.scheme);
  }
  return categoricalColor(index);
};

const marksOf = (
  { resolution, x, offers }: XyContext,
  draft: SeriesDraft,
  order: ReadonlyMap<number | string, number>,
  isPartial: (at: number | string, layerIndex: number) => boolean
): XyMark[] => {
  const yLabel = resolution.column(draft.yColumn).label;
  const ordered = draft.rows
    .filter((row) => {
      const at = x.of(row);
      return typeof at !== 'number' || !Number.isNaN(at);
    })
    .sort((a, b) => {
      const ax = x.of(a);
      const bx = x.of(b);
      return typeof ax === 'number' && typeof bx === 'number'
        ? ax - bx
        : (order.get(ax) ?? 0) - (order.get(bx) ?? 0);
    });
  const dims = [
    ...(x.id === undefined ? [] : [x.id]),
    ...(draft.split ? [draft.split.column] : []),
  ];
  return ordered.map((row) => {
    const at = x.of(row);
    const y = toNumber(resolution.cell(draft.yColumn, row)) ?? null;
    const label = resolution.text(draft.yColumn, row);
    const description = describe([
      ...(x.column === undefined
        ? []
        : [[x.column.label, x.text(row)] as const]),
      ...(draft.split ? [[draft.split.label, draft.split.text] as const] : []),
      [yLabel, label],
    ]);
    const partial = isPartial(at, draft.layerIndex);
    const mark: XyMark = {
      source: { rows: [row], columns: [...dims, draft.yColumn] },
      x: at,
      y,
      label,
      description,
      ...(partial ? { partial } : {}),
      ...(offers('datum')
        ? {
            selection: {
              target: 'datum' as const,
              rows: [row],
              columns: dims,
              values: Object.fromEntries(
                dims.map((id) => [id, resolution.cell(id, row)])
              ),
              description,
              series: { layer: draft.layerIndex, y: draft.yIndex },
              seriesKey: draft.key,
            },
          }
        : {}),
    };
    return mark;
  });
};

/** The columns and values a series' or legend item's selection names: its split, if any. */
const splitSelection = ({ split }: SeriesDraft) => ({
  columns: split ? [split.column] : [],
  values: split ? { [split.column]: split.cell } : {},
});

const toSeries = (
  { node, x, offers }: XyContext,
  draft: SeriesDraft,
  color: SceneColor,
  description: string,
  marks: XyMark[]
): XySeries => {
  const { columns, values } = splitSelection(draft);
  // Rows that drew a mark; a row whose x is missing draws none.
  const rows = [...new Set(marks.flatMap(({ source }) => source.rows))].sort(
    (a, b) => a - b
  );
  return {
    series: { layer: draft.layerIndex, y: draft.yIndex },
    key: draft.key,
    label: draft.label,
    mark: draft.layer.mark,
    axis: draft.axis,
    color,
    ...(draft.layer.stack
      ? {
          stack: { group: draft.axis, mode: draft.layer.stack },
        }
      : {}),
    interpolation: node.style?.interpolation ?? 'linear',
    fitting: {
      kind: node.style?.fitting?.kind ?? 'none',
      emphasize: node.style?.fitting?.emphasize ?? false,
      extend: node.style?.fitting?.extend ?? 'none',
    },
    points: node.style?.points ?? 'auto',
    areaOpacity: node.style?.areaOpacity ?? DEFAULTS.areaOpacity,
    areaFill: node.style?.areaFill ?? DEFAULTS.areaFill,
    valueLabels:
      draft.layer.mark === 'bar' && (node.style?.barValueLabels ?? false),
    source: {
      rows,
      columns: [
        ...(x.id === undefined ? [] : [x.id]),
        ...columns,
        draft.yColumn,
      ],
    },
    ...(offers('series') && rows.length > 0
      ? {
          selection: {
            target: 'series' as const,
            rows,
            columns,
            values,
            description,
            series: { layer: draft.layerIndex, y: draft.yIndex },
            seriesKey: draft.key,
          },
        }
      : {}),
    marks,
  };
};

const toLegendItem = (
  { node, resolution, hidden, offers }: XyContext,
  { draft, description, series }: ResolvedSeries,
  extent: XExtent | undefined
): SceneLegendItem => {
  const { marks, source } = series;
  return {
    series: series.series,
    key: series.key,
    label: series.label,
    color: series.color,
    hidden: hidden.has(series.key),
    statistics: legendStatistics(
      node.legend?.statistics ?? [],
      marks,
      extent,
      resolution,
      draft.yColumn
    ),
    source,
    description,
    ...(offers('legend') && source.rows.length > 0
      ? {
          selection: {
            target: 'legend' as const,
            rows: source.rows,
            ...splitSelection(draft),
            description,
            series: series.series,
            seriesKey: series.key,
          },
        }
      : {}),
  };
};

/** The Scene of an `xyChart` node. */
export const resolveXy = (
  node: XyChartNode,
  options: ResolveChartOptions
): XyScene => {
  const context = xyContext(node, options);
  const { resolution, interactions } = context;
  const drafts = draftSeries(context);
  const { categories, order, numericXs } = resolveCategories(context, drafts);
  const missingCategories = missingCategoriesOf(context, categories);
  const isPartial = partialBucketOf(context, numericXs);
  const resolved: ResolvedSeries[] = drafts.map((draft, index) => {
    const color = colorOf(context, draft, index);
    const description = draft.split
      ? describe([[draft.split.label, draft.split.text]])
      : draft.label;
    const marks = marksOf(context, draft, order, isPartial);
    return {
      draft,
      description,
      series: toSeries(context, draft, color, description, marks),
    };
  });
  const series = resolved.map(({ series }) => series);

  const referenceLinesByLayer = referenceLinesOf(context);
  const referenceLines = referenceLinesByLayer.flat();
  const xAxis = xAxisOf(context, series, numericXs);
  const extent: XExtent | undefined =
    context.x.scale === 'ordinal' || numericXs.length === 0
      ? undefined
      : {
          first: numericXs.reduce((low, at) => Math.min(low, at)),
          last: numericXs.reduce((high, at) => Math.max(high, at)),
        };
  const legendItems = resolved.map((entry) =>
    toLegendItem(context, entry, extent)
  );
  const annotationsByLayer = annotationsOf(context);
  const sentence = summarize(context, resolved);

  const empty = series.some(({ marks }) => marks.some(({ y }) => y !== null))
    ? undefined
    : { reason: 'noResults' as const, text: NO_RESULTS };

  const y = yAxisOf(context, 'y', referenceLines);
  const y2 = yAxisOf(context, 'y2', referenceLines);
  const currentTime =
    node.style?.currentTime === undefined
      ? undefined
      : toEpoch(node.style.currentTime);
  const layers: XySceneLayer[] = node.layers.flatMap(
    (layer, layerIndex): XySceneLayer[] => {
      if (layer.kind === 'data') {
        return series
          .filter(({ series: source }) => source.layer === layerIndex)
          .map((series): XySceneLayer => ({ kind: 'series', series }));
      }
      if (layer.kind === 'referenceLines') {
        return (referenceLinesByLayer[layerIndex] ?? []).map(
          (line): XySceneLayer => ({ kind: 'referenceLine', line })
        );
      }
      return (annotationsByLayer[layerIndex] ?? []).map(
        (annotation): XySceneLayer => ({ kind: 'annotation', annotation })
      );
    }
  );

  const legendConfig = node.legend;
  const visibility = legendConfig?.visibility ?? 'auto';
  const legendAnnotations =
    legendConfig?.annotations === 'hide'
      ? []
      : legendAnnotationsOf(annotationsByLayer.flat());
  return {
    kind: 'xy',
    ...sceneBase(resolution, node),
    summary: titled(node.title, sentence),
    interactions,
    orientation: node.orientation ?? 'vertical',
    axes: { x: xAxis, ...(y ? { y } : {}), ...(y2 ? { y2 } : {}) },
    categories,
    ...(missingCategories ? { missingCategories } : {}),
    layers,
    legend: {
      visible:
        visibility === 'visible' ||
        (visibility === 'auto' &&
          (series.length > 1 || legendAnnotations.length > 0)),
      position: legendConfig?.position ?? 'right',
      ...(legendConfig?.inside ? { inside: legendConfig.inside } : {}),
      layout: legendConfig?.layout ?? 'list',
      ...(legendConfig?.columns === undefined
        ? {}
        : { columns: legendConfig.columns }),
      maxLines: legendConfig?.maxLines ?? 1,
      size: legendConfig?.size ?? 'auto',
      ...(legendConfig?.seriesHeader === undefined
        ? {}
        : { header: legendConfig.seriesHeader }),
      items: legendItems,
      annotations: legendAnnotations,
    },
    barMinimumHeight: node.style?.barMinimumHeight ?? DEFAULTS.barMinimumHeight,
    subduedInk: textOn(
      resolution.chrome.textSubdued,
      resolution.chrome.background
    ),
    ...(currentTime === undefined ? {} : { currentTime }),
    ...(empty ? { empty } : {}),
  };
};
