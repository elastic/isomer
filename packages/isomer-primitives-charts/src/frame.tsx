/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A document to draw charts into on the `snapshot` surface: the body in a
// column on the scheme's background, sized to its content. Its palette carries
// `scheme`, which the pack's charts read to resolve for that scheme.

import type { Frame } from '@elastic/isomer-sdk';

import type { ColorScheme } from './scene';
import { CHART_CHROME, CHARTS_THEME } from './theme';

/** The palette {@link chartsFrame} draws with, per scheme. */
export interface ChartsFrameTheme {
  readonly scheme: ColorScheme;
  readonly background: string;
  readonly text: string;
}

const themeFor = (scheme: ColorScheme): ChartsFrameTheme => ({
  scheme,
  background: CHART_CHROME[scheme].background,
  text: CHART_CHROME[scheme].text,
});

const { width, padding, gap, title, subtitle } = CHARTS_THEME.frame;

/** One line at `size`, so the line is as tall as `estimateHeight` counts it. */
const line = (size: number) => ({
  margin: 0,
  fontSize: size,
  lineHeight: `${size}px`,
});

/** A content-sized page of charts. Register as `frames: { charts: chartsFrame }`. */
export const chartsFrame: Frame<ChartsFrameTheme> = {
  defaultWidth: width,
  contentWidth: (pageWidth) => Math.max(0, pageWidth - 2 * padding),
  sizing: 'content',
  theme: { light: themeFor('light'), dark: themeFor('dark') },
  estimateHeight: (composition, dispatcher) => {
    const nodes = composition.body.map((node) =>
      dispatcher.estimateSnapshotHeight(node)
    );
    return (
      2 * padding +
      (composition.title ? title + gap : 0) +
      (composition.subtitle ? subtitle + gap : 0) +
      nodes.reduce((total, height) => total + height, 0) +
      Math.max(0, nodes.length - 1) * gap
    );
  },
  wrap: (header, body, { width: pageWidth, theme }) => {
    const items = [
      ...(header.title ? [<h1 style={line(title)}>{header.title}</h1>] : []),
      ...(header.subtitle
        ? [<p style={line(subtitle)}>{header.subtitle}</p>]
        : []),
      ...body,
    ];
    return (
      <div
        style={{
          width: pageWidth,
          padding,
          boxSizing: 'border-box',
          background: theme.background,
          color: theme.text,
        }}>
        {/* Block flow, not a flex `gap`, so a block's own margin collapses with the gap: the larger sets the space. */}
        {items.map((item, index) => (
          <div key={index} style={index === 0 ? undefined : { marginTop: gap }}>
            {item}
          </div>
        ))}
      </div>
    );
  },
};
