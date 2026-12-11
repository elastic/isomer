/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticChartsStudio } from '@elastic/isomer-charts-elastic/studio';
import { defineStudioConfig } from '@elastic/isomer-studio';

import { slidesStudio } from './packages/isomer-primitives-slides/studio/slides_studio';

/** The repository's Studio: every in-repo pack, drawn in the browser alone. */
export default defineStudioConfig({
  presets: [slidesStudio, elasticChartsStudio],
  images: false,
  imageFonts: './packages/isomer-primitives-slides/studio/image_fonts.ts',
});
