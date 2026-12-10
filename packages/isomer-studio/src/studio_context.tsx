/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';
import type { PrimitiveNode } from '@elastic/isomer-sdk';
import type { Composition } from '@elastic/isomer-sdk';
import type { JsxShim } from '@elastic/isomer-sdk/author';
import type { ZodType } from 'zod';

import type { StudioApp, StudioRuntime, StudioTheme } from './config';
import type { RuntimeDocs } from './model/describe_runtime';
import type { CreateReactContext } from './surfaces/adopt_stylesheet';
import type { JsxTransform, PostSlack, RasterizePng, RenderPdf } from './types';

export type { StudioTheme } from './config';

export interface StudioContextValue {
  runtime: StudioRuntime;
  apps: readonly StudioApp[];
  /** The config's `featured`, or undefined to draw at random on Home. */
  featured?: readonly string[] | undefined;
  docs: RuntimeDocs;
  shim: JsxShim;
  schemaFor: (type: string) => ZodType | undefined;
  theme: StudioTheme;
  /** Wraps nodes in the pack's composition for the current theme, through `composeExample`. */
  compose: (nodes: readonly PrimitiveNode[]) => Composition;
  createReactContext?: CreateReactContext | undefined;
  /** The CSS of the config's `stylesheetFiles` for the theme, as loaded so far. */
  stylesheetFileCss?: readonly string[] | undefined;
  transformJsx?: JsxTransform | undefined;
  rasterizePng?: RasterizePng | undefined;
  renderPdf?: RenderPdf | undefined;
  postSlack?: PostSlack | undefined;
}

const StudioContext = createContext<StudioContextValue | undefined>(undefined);

export const StudioContextProvider = StudioContext.Provider;

export const useStudio = (): StudioContextValue => {
  const value = useContext(StudioContext);
  if (!value) {
    throw new Error('useStudio must be used inside IsomerStudio.');
  }
  return value;
};
