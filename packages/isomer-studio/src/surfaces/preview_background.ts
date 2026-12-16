/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

import { shellGlows } from '../chrome/shell_background';

/** True inside a box that already paints {@link usePreviewBackground}, so nested previews leave it to that box. */
export const PaintedCanvas = createContext(false);

const usePreviewColors = () => {
  const { euiTheme, colorMode } = useEuiTheme();
  const { backgroundBasePrimary, backgroundBasePlain, borderBasePlain } =
    euiTheme.colors;
  // Home's light base; the dark one would clash with the Workbench's panes.
  const base =
    colorMode === 'LIGHT' ? backgroundBasePrimary : backgroundBasePlain;
  return { euiTheme, base, dot: borderBasePlain };
};

/** A dot grid over Home's glows, painted once per canvas: a nested canvas would restart both at its own edges. */
export const usePreviewBackground = () => {
  const { euiTheme, base, dot } = usePreviewColors();
  const glows = shellGlows(euiTheme, 'docs');

  return css`
    background-color: ${base};
    background-image:
      radial-gradient(circle, ${dot} 1px, transparent 1px), ${glows.join(', ')};
    background-size: 16px 16px ${glows.map(() => ', auto').join('')};
    background-position: 8px 8px ${glows.map(() => ', 0 0').join('')};
  `;
};

/** The render's bounds over {@link usePreviewBackground}: ringed by a gutter in the canvas color. */
export const usePreviewFrame = () => {
  const { base } = usePreviewColors();

  return css`
    background-color: color-mix(in srgb, ${base} 30%, transparent);
    box-shadow:
      0 0 0 2px ${base},
      0 0 12px rgb(0 0 0 / 9%);
  `;
};
