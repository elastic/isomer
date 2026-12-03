/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Kibana's `LINES_MARKER_SIZE` (`expression_xy/public/helpers/annotations.tsx`). */
const ROOM = 20;

/** Kibana's line-annotation and reference-line marker sizes, in pixels. */
export const LINE_MARKER = {
  /** The room a glyph, or a line of text, takes beside the plot. */
  room: ROOM,
  /** EUI's `m` icon. */
  glyph: 16,
  /** `MarkerBody`'s length for text, across the line or turned along it. */
  text: ROOM * 3,
  /** `MarkerBody`'s width for the box it turns side text in, to read upward. */
  turnedBox: ROOM,
  /** `NumberIcon`'s badge for a group's count: EUI's `size.base` high, `xxxs` medium text. */
  badge: { size: 16, font: 9, weight: 450, letterSpacing: -0.5 },
} as const;
