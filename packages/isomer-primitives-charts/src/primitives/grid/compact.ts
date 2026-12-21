/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Each box's row once the grid settles, as Kibana's grid settles a section
 * ([`resolveGridSection`](https://github.com/elastic/kibana/blob/main/src/platform/packages/private/kbn-grid-layout/grid/utils/resolve_grid_section.ts)):
 * in reading order, each box rises until it meets one before it or the top,
 * and a box overlapping one before it lands below it.
 */
export const settledRows = (
  boxes: readonly Box[],
  columns: number
): number[] => {
  // A box rises to the deepest bottom so far across its columns.
  // shortcut: exact for layouts without overlaps, as the dashboard saves; where several boxes overlap at once, Kibana's row-at-a-time push can order them differently. Port `resolvePanelCollisions` if authored overlaps must match.
  const bottoms: number[] = [];
  const rows: number[] = [];
  boxes
    .map((box, index) => ({ box, index }))
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x || a.index - b.index)
    .forEach(({ box: { x, w, h }, index }) => {
      // Children are walked on input that failed the schema, so bound the scan.
      const start = Math.max(0, Math.min(x, columns));
      const end = Math.min(start + w, columns);
      let row = 0;
      for (let column = start; column < end; column++) {
        row = Math.max(row, bottoms[column] ?? 0);
      }
      for (let column = start; column < end; column++) {
        bottoms[column] = row + h;
      }
      rows[index] = row;
    });
  return rows;
};
