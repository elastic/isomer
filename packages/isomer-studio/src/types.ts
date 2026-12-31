/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import type { RenderPdf } from '@elastic/isomer-sdk/studio';

import type { LoadedStudioConfig } from './config';

export type { RenderPdf };

/**
 * Compiles JSX source to JavaScript using the classic runtime: elements become `h(...)` calls and
 * fragments `Fragment`.
 */
export type JsxTransform = (source: string) => Promise<string>;

/** Raster pixels per CSS pixel in a {@link RasterizePng} image. */
export const PNG_SCALE = 2;

/**
 * Rasterizes a composition to PNG on the host, which can run `@elastic/isomer-image-takumi` where the browser can't.
 * The image is drawn at {@link PNG_SCALE}, and the preview shows it at its size in CSS pixels.
 */
export type RasterizePng = (
  composition: Composition,
  options: { signal: AbortSignal }
) => Promise<Blob>;

/** A token and channel entered in the Studio, for a dev server whose environment names none. */
export interface SlackDestination {
  token: string;
  channel: string;
}

/** Posts a Slack message from the host; resolves `needs-destination` when it knows of no token and channel. */
export type PostSlack = (
  message: { text: string; blocks: readonly unknown[] },
  destination?: SlackDestination
) => Promise<'posted' | 'needs-destination'>;

export interface IsomerStudioProps extends LoadedStudioConfig {
  /** Compiles edited JSX; without it the editor offers JSON only. */
  transformJsx?: JsxTransform | undefined;
  /** Adds a PNG preview beneath the `snapshot` surface; without it there is none. */
  rasterizePng?: RasterizePng | undefined;
  /** Lets apps download PDFs; without it they can't. */
  renderPdf?: RenderPdf | undefined;
  /** Adds a "Post to Slack" button to the Slack source view; without it there is none. */
  postSlack?: PostSlack | undefined;
  /** Why the config's latest apps were rejected, shown above the page. */
  configProblems?: readonly string[] | undefined;
}
