/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The legend of an xy Scene that lists annotations. Elastic Charts' legend
// lists series alone, so this one takes its place through `customLegend` and
// draws its markup (`components/legend/legend_list.tsx`, `label.tsx` and
// `legend_icon.tsx`) with Elastic Charts' own classes, so its stylesheet lays
// it out as it lays out its own: the series first, then each annotation with
// its marker or fill as the swatch.

import type { CSSProperties, ReactNode } from 'react';
import type { CustomLegend, CustomLegendProps } from '@elastic/charts';
import {
  cls,
  type SceneLegendAnnotation,
  type SceneRenderEnv,
  type XyScene,
} from '@elastic/isomer-primitives-charts/scene';

import { offers } from '../../shared/events';
import { Glyph } from '../../shared/glyphs';
import { legendActionButtons } from '../../shared/legend';
import { elasticModule, LEGEND_SWATCH } from '../../shared/styles';

import { legendSelect, seriesOf, seriesSpecId } from './events';

type Item = CustomLegendProps['items'][number];

/** Elastic Charts' `MARKER_SIZE`, half a swatch. */
const MARKER = LEGEND_SWATCH / 2;
/** An annotation glyph, as wide as a series marker's box less its padding. */
const GLYPH = 12;
/** A range's swatch: a band as wide as the glyph, half as tall. */
const BAND = { width: GLYPH, height: GLYPH / 2, radius: 1 };

/** EUI's `eyeClosed`, which Elastic Charts' legend draws for a hidden series. */
const EYE_CLOSED =
  'M5.318 13.47l.776-.776A6.04 6.04 0 0 0 8 13c1.999 0 3.74-.956 5.225-2.587A12.097 12.097 0 0 0 14.926 8a12.097 12.097 0 0 0-1.701-2.413l-.011-.012.707-.708c1.359 1.476 2.045 2.976 2.058 3.006.014.03.021.064.021.098v.06a.24.24 0 0 1-.02.097C15.952 8.188 13.291 14 8 14a7.03 7.03 0 0 1-2.682-.53zM2.04 11.092C.707 9.629.034 8.158.02 8.128A.24.24 0 0 1 0 8.03v-.059c0-.034.007-.068.02-.098C.048 7.813 2.709 2 8 2c.962 0 1.837.192 2.625.507l-.78.78A6.039 6.039 0 0 0 8 3c-2 0-3.74.956-5.225 2.587a12.098 12.098 0 0 0-1.701 2.414 12.11 12.11 0 0 0 1.674 2.383l-.708.708zM8.362 4.77L7.255 5.877a2.262 2.262 0 0 0-1.378 1.378L4.77 8.362A3.252 3.252 0 0 1 8.362 4.77zm2.86 2.797a3.254 3.254 0 0 1-3.654 3.654l1.06-1.06a2.262 2.262 0 0 0 1.533-1.533l1.06-1.06zm-9.368 7.287a.5.5 0 0 1-.708-.708l13-13a.5.5 0 0 1 .708.708l-13 13z';

/** The chart margins Elastic Charts pads a legend list with. */
export interface LegendMargins {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

interface Layout {
  readonly vertical: boolean;
  /** Elastic Charts' grid list, rather than its `list` layout. */
  readonly grid: boolean;
  readonly floatingColumns?: number;
}

/** As `legendProps` places the legend. */
const layoutOf = ({ legend }: XyScene): Layout => {
  if (legend.inside) {
    return { vertical: true, grid: true, floatingColumns: legend.columns ?? 1 };
  }
  const vertical = legend.position === 'left' || legend.position === 'right';
  return { vertical, grid: vertical || legend.layout === 'grid' };
};

/** Elastic Charts' `getLegendListStyle`. */
const listStyle = (
  { vertical, floatingColumns }: Layout,
  margins: LegendMargins,
  verticalWidth: number,
  total: number
): CSSProperties =>
  vertical
    ? {
        paddingTop: margins.top,
        paddingBottom: margins.bottom,
        ...(floatingColumns === undefined
          ? {}
          : {
              gridTemplateColumns: `repeat(${Math.min(Math.max(floatingColumns, 1), total)}, auto)`,
            }),
      }
    : {
        paddingLeft: margins.left,
        paddingRight: margins.right,
        gridTemplateColumns:
          total === 1
            ? '1fr'
            : `repeat(auto-fill, minmax(${verticalWidth}px, 1fr))`,
      };

const itemClass = (layout: Layout, hidden = false, onHover = false) =>
  [
    'echLegendItem',
    hidden && 'echLegendItem--hidden',
    layout.vertical && 'echLegendItem--vertical',
    onHover && 'echLegendItem--actionOnHover',
  ]
    .filter(Boolean)
    .join(' ');

/** Elastic Charts' `Label` classes: a `list` layout truncates to one line, a grid to `maxLines`. */
const labelProps = (
  layout: Layout,
  maxLines: number,
  clickable: boolean
): { className: string; style: CSSProperties } => {
  const single = !layout.grid || maxLines === 1;
  return {
    className: [
      'echLegendItem__label',
      clickable && 'echLegendItem__label--clickable',
      single
        ? 'echLegendItem__label--singleline'
        : 'echLegendItem__label--multiline',
    ]
      .filter(Boolean)
      .join(' '),
    style: single ? {} : { WebkitLineClamp: maxLines },
  };
};

/** Elastic Charts' `LegendIcon` for a series: a circle in its color. */
const SeriesSwatch = ({ color }: { color: string }) => (
  <svg width={LEGEND_SWATCH} height={LEGEND_SWATCH} aria-hidden="true">
    <circle
      cx={MARKER}
      cy={MARKER}
      r={(MARKER - 1) / 2}
      fill={color}
      stroke={color}
      strokeWidth={1}
    />
  </svg>
);

/** In the hidden item's text color, as Elastic Charts' `Icon` draws it. */
const HiddenSwatch = () => (
  <svg
    width={LEGEND_SWATCH}
    height={LEGEND_SWATCH}
    viewBox="-3 -3 22 22"
    aria-hidden="true">
    <path d={EYE_CLOSED} fill="currentColor" />
  </svg>
);

/** Elastic Charts' `getInteractivityAriaLabel`, without the modifier key. */
const toggleHint = (hidden: boolean, shown: number, hiddenCount: number) => {
  if (hidden) {
    return 'Click: to show';
  }
  if (shown === 1) {
    return 'Click: to show all';
  }
  return hiddenCount > 0 ? 'Click: to hide' : 'Click: to show';
};

/** A point's marker, as the chart draws it, or a range's fill. */
const AnnotationSwatch = ({
  annotation,
  env,
}: {
  annotation: SceneLegendAnnotation;
  env: SceneRenderEnv;
}) => (
  <span className={cls(env, elasticModule.handles.legendSwatch)}>
    {annotation.kind === 'point' ? (
      <Glyph
        name={annotation.icon ?? 'default'}
        color={annotation.color}
        size={GLYPH}
      />
    ) : (
      <svg width={BAND.width} height={BAND.height} aria-hidden="true">
        <rect
          width={BAND.width}
          height={BAND.height}
          rx={BAND.radius}
          fill={annotation.color}
        />
      </svg>
    )}
  </span>
);

/** One item: its swatch, its label and any action, as Elastic Charts' `LegendList` lays them out. */
const itemBody = (
  layout: Layout,
  swatch: ReactNode,
  label: ReactNode,
  action: ReactNode
): ReactNode => {
  const color = (
    <div className="echLegend__colorWrapper">
      <div className="echLegendItem__color">{swatch}</div>
    </div>
  );
  return layout.grid ? (
    <>
      {color}
      {label}
      {action}
    </>
  ) : (
    <span className="echLegendItem__colorLabel">
      {color}
      {label}
      {action}
    </span>
  );
};

/**
 * Elastic Charts' legend with the Scene's annotations after its series, for
 * `customLegend`. Each series keeps its toggle, hover highlight and the legend
 * action, which `customLegend` does not draw for it.
 */
export const annotatedLegend = (
  scene: XyScene,
  env: SceneRenderEnv,
  margins: LegendMargins,
  verticalWidth: number
): CustomLegend => {
  const layout = layoutOf(scene);
  const { maxLines, annotations } = scene.legend;
  const series = seriesOf(scene);
  const action = offers(scene, env, 'legend');
  const AnnotatedLegend = ({ items }: CustomLegendProps) => {
    const total = items.length + annotations.length;
    const hiddenCount = items.filter((item) => item.isSeriesHidden).length;
    const seriesItem = (item: Item, index: number) => {
      const owner = series.find(
        (one) => seriesSpecId(one) === item.seriesIdentifiers[0]?.specId
      );
      const label = owner?.label ?? item.label;
      const hidden = item.isSeriesHidden ?? false;
      const toggleable = items.length > 1;
      const { className, style } = labelProps(layout, maxLines, toggleable);
      const toggle = (negate: boolean) => item.onItemClickAction(negate);
      return (
        <li
          key={`series-${index}`}
          className={itemClass(layout, hidden, action)}
          onMouseEnter={item.onItemOverActon}
          onMouseLeave={item.onItemOutAction}
          data-ech-series-name={label}>
          <div className="background" />
          {itemBody(
            layout,
            hidden ? (
              <HiddenSwatch />
            ) : (
              <SeriesSwatch color={owner?.color ?? item.color} />
            ),
            toggleable ? (
              <div
                role="button"
                tabIndex={0}
                className={className}
                style={style}
                title={label}
                aria-pressed={hidden}
                aria-label={`${label}; ${toggleHint(hidden, items.length - hiddenCount, hiddenCount)}`}
                onClick={({ metaKey, ctrlKey }) => toggle(metaKey || ctrlKey)}
                onKeyDown={({ key, metaKey, ctrlKey }) => {
                  if (key === ' ' || key === 'Enter') {
                    toggle(metaKey || ctrlKey);
                  }
                }}>
                {label}
              </div>
            ) : (
              <div className={className} style={style} title={label}>
                {label}
              </div>
            ),
            action && owner ? (
              <div className="echLegendItem__action">
                {legendActionButtons(env, label, (negate) =>
                  legendSelect(scene, env, owner, negate)
                )}
              </div>
            ) : null
          )}
        </li>
      );
    };
    const annotationItem = (
      annotation: SceneLegendAnnotation,
      index: number
    ) => {
      const { className, style } = labelProps(layout, maxLines, false);
      return (
        <li
          key={`annotation-${index}`}
          className={itemClass(layout)}
          data-ech-series-name={annotation.label}>
          <div className="background" />
          {itemBody(
            layout,
            <AnnotationSwatch annotation={annotation} env={env} />,
            <div className={className} style={style} title={annotation.label}>
              {annotation.label}
            </div>,
            null
          )}
        </li>
      );
    };
    return (
      <div
        className={
          layout.grid ? 'echLegendGridListContainer' : 'echLegendListContainer'
        }>
        <ul
          className={layout.grid ? 'echLegendGridList' : 'echLegendList'}
          style={listStyle(layout, margins, verticalWidth, total)}>
          {items.map(seriesItem)}
          {annotations.map(annotationItem)}
        </ul>
      </div>
    );
  };
  return AnnotatedLegend;
};
