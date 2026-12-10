/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineStudioConfig } from '@elastic/isomer-studio';

import { slidesStudio } from './studio/slides_studio';

export default defineStudioConfig({
  presets: [slidesStudio],
  imageFonts: './studio/image_fonts.ts',
});
