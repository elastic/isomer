/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The markers Kibana's xy chart draws at the end of a point annotation or a
// reference line (`expression_xy/public/helpers/annotations.tsx`, `Marker`
// and `MarkerBody`), and the room it leaves them. A marker's glyph and text
// are one element, laid out by its own rules, so Node draws it as the browser
// does.

import {
  cls,
  type SceneAnnotation,
  type SceneAxis,
  type SceneColor,
  type SceneReferenceLine,
  type SceneRenderEnv,
  varStyle,
  type XyScene,
} from '@elastic/isomer-primitives-charts/scene';

import { Glyph, type MarkerGlyph } from '../../shared/glyphs';
import { POSITION } from '../../shared/legend';
import { elasticModule } from '../../shared/styles';

import { annotationGroups } from './annotation_groups';
import { LINE_MARKER } from './line_marker';

const SIDES = ['top', 'bottom', 'left', 'right'] as const;

type Side = (typeof SIDES)[number];

interface LineMarker {
  readonly glyph?: MarkerGlyph;
  readonly text?: string;
  /** A group's count, on a badge in `color`, in place of a glyph. */
  readonly badge?: { readonly count: string; readonly ink: SceneColor };
  readonly color: SceneColor;
  /** Where it sits on screen. */
  readonly side: Side;
}

/** Kibana's `mapVerticalToHorizontalPlacement`. */
const ROTATED: Record<Side, Side> = {
  top: 'right',
  bottom: 'left',
  left: 'bottom',
  right: 'top',
};

const onScreen = (scene: XyScene, side: Side): Side =>
  scene.orientation === 'horizontal' ? ROTATED[side] : side;

/** A point annotation's marker, Kibana's triangle when the Scene names no glyph; a group of several events draws its count on a badge instead, `9+` past nine, as Kibana's `NumberIcon` does. */
export const annotationMarker = (
  annotation: Extract<SceneAnnotation, { kind: 'point' }>,
  scene: XyScene,
  count = 1
): LineMarker =>
  count > 1
    ? {
        badge: {
          count: count < 10 ? String(count) : '9+',
          ink: annotation.ink,
        },
        color: annotation.color,
        side: onScreen(scene, 'top'),
      }
    : {
        glyph: annotation.icon ?? 'default',
        ...(annotation.text === undefined ? {} : { text: annotation.text }),
        color: annotation.color,
        side: onScreen(scene, 'top'),
      };

/** Kibana's `getBaseIconPlacement` on a vertical chart: `auto` puts a y line's marker across the plot from its axis, unless an axis is there. */
const referenceSide = (line: SceneReferenceLine, scene: XyScene): Side => {
  if (line.axis === 'x') {
    return 'top';
  }
  if (line.textPosition !== 'auto') {
    return line.textPosition;
  }
  if (line.axis === 'y') {
    return scene.axes.y2 ? 'left' : 'right';
  }
  return scene.axes.y ? 'right' : 'left';
};

/** A reference line's marker, when it has a glyph or text. */
export const referenceLineMarker = (
  line: SceneReferenceLine,
  scene: XyScene
): LineMarker | undefined =>
  line.icon === undefined && line.label === undefined
    ? undefined
    : {
        ...(line.icon === undefined ? {} : { glyph: line.icon }),
        ...(line.label === undefined ? {} : { text: line.label }),
        color: line.color,
        side: onScreen(scene, referenceSide(line, scene)),
      };

/** How far Kibana turns its triangle to point at the plot. */
const TOWARD_PLOT: Record<Side, number> = {
  top: 0,
  right: 90,
  bottom: 180,
  left: 270,
};

const LineMarkerElement = ({
  marker: { glyph, text, badge, color, side },
  env,
}: {
  marker: LineMarker;
  env: SceneRenderEnv;
}) => {
  const { handles, vars } = elasticModule;
  const level = side === 'top' || side === 'bottom';
  const drawnGlyph = badge ? (
    <span
      key="glyph"
      className={cls(env, handles.lineMarkerBadge)}
      style={varStyle(vars.badge, { fill: color, ink: badge.ink })}>
      {badge.count}
    </span>
  ) : glyph === undefined ? null : (
    <Glyph
      key="glyph"
      name={glyph}
      {...{ color }}
      size={LINE_MARKER.glyph}
      rotate={glyph === 'default' ? TOWARD_PLOT[side] : 0}
    />
  );
  const label =
    text === undefined ? null : (
      <span
        key="text"
        className={cls(
          env,
          handles.lineMarkerText,
          handles.lineMarkerTextLevel,
          level ? undefined : handles.lineMarkerTextTurned
        )}
        style={varStyle(vars.ink, { color })}>
        {text}
      </span>
    );
  const drawnText =
    label === null || level ? (
      label
    ) : (
      <div key="text" className={cls(env, handles.lineMarkerTurned)}>
        {label}
      </div>
    );
  // The glyph sits next to the plot, the text beyond it.
  const glyphFirst = side === 'bottom' || side === 'right';
  return (
    <div
      className={cls(
        env,
        handles.lineMarker,
        level ? handles.lineMarkerColumn : handles.lineMarkerRow
      )}>
      {glyphFirst ? [drawnGlyph, drawnText] : [drawnText, drawnGlyph]}
    </div>
  );
};

/** The `LineAnnotation` props that draw a marker; none without one. */
export const markerProps = (
  marker: LineMarker | undefined,
  env: SceneRenderEnv
) =>
  marker === undefined
    ? {}
    : {
        marker: <LineMarkerElement {...{ marker, env }} />,
        markerPosition: POSITION[marker.side],
      };

/** Kibana's `getLinesCausedPaddings`: a room on each side with a marker, two where a glyph has text. */
export const markerRooms = (
  scene: XyScene,
  groups = annotationGroups(scene)
): Partial<Record<Side, number>> => {
  const rooms: Partial<Record<Side, number>> = {};
  for (const [position, layer] of scene.layers.entries()) {
    const group = groups.get(position);
    const marker =
      layer.kind === 'referenceLine'
        ? referenceLineMarker(layer.line, scene)
        : group
          ? annotationMarker(group.annotation, scene, group.count)
          : undefined;
    if (marker !== undefined) {
      const room =
        LINE_MARKER.room *
        (marker.glyph !== undefined && marker.text !== undefined ? 2 : 1);
      rooms[marker.side] = Math.max(rooms[marker.side] ?? 0, room);
    }
  }
  return rooms;
};

/** Whether an axis prints anything its padding can push out. */
const labels = (axis: SceneAxis) => axis.showTicks || axis.title !== undefined;

/** The room an axis leaves a marker on its side: beyond its tick labels, else beyond its title, as Kibana pads them. */
export const axisMarkerPadding = (
  axis: SceneAxis,
  rooms: Partial<Record<Side, number>>
): {
  tickLabel?: { padding: { inner: number } };
  axisTitle?: { padding: { inner: number } };
} => {
  const inner = rooms[axis.position];
  if (inner === undefined || !labels(axis)) {
    return {};
  }
  return axis.showTicks
    ? { tickLabel: { padding: { inner } } }
    : { axisTitle: { padding: { inner } } };
};

/** Kibana's `computeChartMargins`: the room on a side no axis labels. */
export const markerMargins = (
  scene: XyScene,
  rooms: Partial<Record<Side, number>>
): Partial<Record<Side, number>> => {
  const labelled = new Set(
    [scene.axes.x, scene.axes.y, scene.axes.y2].flatMap((axis) =>
      axis && labels(axis) ? [axis.position] : []
    )
  );
  const margins: Partial<Record<Side, number>> = {};
  for (const side of SIDES) {
    const room = rooms[side];
    if (room !== undefined && !labelled.has(side)) {
      margins[side] = room;
    }
  }
  return margins;
};
