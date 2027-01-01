/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chartsFrame } from './frame';
import { chartsPack, chartsStylesheet, createChartsPack } from './pack';
import { chartsStudio, createChartsStudio } from './studio';

const chart = { type: 'metric' };
const slide = { type: 'titleSlide' };

describe('chartsStudio', () => {
  it('brings the pack, chartsFrame as charts, and the pack stylesheet', () => {
    expect(chartsStudio.packs).toEqual([chartsPack]);
    expect(chartsStudio.frames).toEqual({ charts: chartsFrame });
    expect(chartsStudio.stylesheet).toBe(chartsStylesheet);
  });

  it('previews a chart on its own and leaves other nodes to the next preset', () => {
    expect(chartsStudio.previewExample?.(chart)).toEqual({
      type: 'composition',
      body: [chart],
    });
    expect(chartsStudio.previewExample?.(slide)).toBeUndefined();
  });

  it('draws a composition of charts alone in chartsFrame', () => {
    const frameOf = (body: { type: string }[]) =>
      chartsStudio.snapshotFrame?.({ type: 'composition', body });
    expect(frameOf([chart, { type: 'grid' }])).toBe('charts');
    expect(frameOf([chart, slide])).toBeUndefined();
    expect(frameOf([])).toBeUndefined();
  });

  it('brings the pack it is given', () => {
    const pack = createChartsPack();
    expect(createChartsStudio(pack).packs).toEqual([pack]);
  });
});
