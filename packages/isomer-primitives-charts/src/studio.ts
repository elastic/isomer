/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitivePack } from '@elastic/isomer-sdk';
import type { StudioPreset } from '@elastic/isomer-sdk/studio';

import { chartsFrame } from './frame';
import { chartsPack, chartsStylesheet } from './pack';

/**
 * The charts pack's part of an Isomer Studio config: `pack`, {@link chartsFrame} as `charts`, a chart previewed on its
 * own, and a composition of charts alone drawn in that frame.
 */
export const createChartsStudio = (
  pack: PrimitivePack = chartsPack
): StudioPreset => {
  const isChart = ({ type }: { type: string }) => pack.types.has(type);
  return {
    name: 'Charts',
    packs: [pack],
    frames: { charts: chartsFrame },
    stylesheet: chartsStylesheet,
    previewExample: (node) =>
      isChart(node) ? { type: 'view', body: [node] } : undefined,
    snapshotFrame: ({ body }) =>
      body.length && body.every(isChart) ? 'charts' : undefined,
  };
};

/** {@link createChartsStudio} for {@link chartsPack}, whose charts draw their summary until an engine is registered. */
export const chartsStudio: StudioPreset = createChartsStudio();
