/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LoadedStudioConfig } from '../config';
import { imagesEnabled } from '../model/images';
import { NEEDS_DESTINATION } from '../model/slack_destination';
import type {
  JsxTransform,
  PostSlack,
  RasterizePng,
  RenderPdf,
} from '../types';

import type { StudioHost } from './mount';
import { assetUrl } from './mount';

const transformJsx: JsxTransform = async (source) => {
  const response = await fetch(assetUrl('transform'), {
    method: 'POST',
    body: source,
  });
  const code = await response.text();
  if (!response.ok) {
    throw new Error(code);
  }
  return code;
};

const rasterizePng: RasterizePng = async (composition, { signal }) => {
  const response = await fetch(assetUrl('png'), {
    method: 'POST',
    body: JSON.stringify(composition),
    signal,
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.blob();
};

const renderPdf: RenderPdf = async (compositions, { title, signal } = {}) => {
  const response = await fetch(assetUrl('pdf'), {
    method: 'POST',
    body: JSON.stringify({ title, compositions }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.blob();
};

const postSlack: PostSlack = async (message, destination) => {
  const response = await fetch(assetUrl('slack'), {
    method: 'POST',
    body: JSON.stringify({ ...message, destination }),
  });
  if (response.status === NEEDS_DESTINATION) {
    return 'needs-destination';
  }
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return 'posted';
};

/** `isomer-studio dev`: the server compiles JSX, rasterizes PNGs, writes PDFs and posts to Slack. */
export const devHost = (config: LoadedStudioConfig): StudioHost => ({
  transformJsx,
  postSlack,
  ...(imagesEnabled(config) && config.runtime.surfaces.snapshot
    ? { rasterizePng, renderPdf }
    : {}),
});
