/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The `snapshot` surface a core runtime registers; this entry loads `react-dom/server`.
export {
  type SnapshotHeightWarning,
  type SnapshotPage,
  type SnapshotPagesResult,
  type SnapshotRenderNodeOptions,
  type SnapshotRenderOptions,
  type SnapshotRenderResult,
  type SnapshotSurface,
  snapshotSurface,
} from './surfaces/snapshot';
