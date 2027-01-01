/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import type {
  StudioApp as SdkStudioApp,
  StudioAppProps as SdkStudioAppProps,
  StudioConfig as SdkStudioConfig,
  StudioPreset as SdkStudioPreset,
} from '@elastic/isomer-sdk/studio';

export type {
  StudioAppPage,
  StudioAppSurface,
  StudioCompose,
  StudioPresetFrame,
  StudioPreviewProps,
  StudioRuntimeInputs,
  StudioStylesheetFile,
  StudioSurfaceProps,
  StudioTheme,
} from '@elastic/isomer-sdk/studio';

/** A runtime whose React renderers resolve style handles through `resolveClassName`. */
export type StudioRuntime = IsomerRuntime<unknown, StyledRenderContext>;

/** What the Studio hands an app's page. */
export type StudioAppProps = SdkStudioAppProps<StudioRuntime>;

/** A page of the Studio that demonstrates the pack, under `#/app/<id>/`. */
export type StudioApp = SdkStudioApp<StudioRuntime>;

/** A package's part of a Studio config. */
export type StudioPreset = SdkStudioPreset<StudioRuntime>;

/**
 * What a pack hands `isomer-studio`, as its config file's default export or its `studioConfig` export.
 * Takes the SDK `StudioConfig`'s parameters: the runtime, then the theme a `runtime` function's frames read.
 */
export type StudioConfig<
  TRuntime extends StudioRuntime = StudioRuntime,
  TTheme = never,
> = SdkStudioConfig<TRuntime, TTheme>;

/** A config with its presets merged in, so it has a runtime. */
export type LoadedStudioConfig = Omit<StudioConfig, 'runtime'> & {
  runtime: StudioRuntime;
};

/** How many primitives Home features when the config names none. */
export const FEATURED_COUNT = 6;

/** Types a config file's default export, or its `studioConfig` export. */
export const defineStudioConfig = <TTheme = never>(
  config: StudioConfig<StudioRuntime, TTheme>
): StudioConfig<StudioRuntime, TTheme> => config;
