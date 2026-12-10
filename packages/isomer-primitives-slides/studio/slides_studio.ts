/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StudioPreset } from '@elastic/isomer-studio';

import { previewSlide } from '../src/examples/preview_slide';
import { slideDeckFrame, slidesPack, slideStylesheet } from '../src/index';

import { decksIcon } from './decks_icon';

/** The slides pack's part of an Isomer Studio config: the pack, its deck frame as `slide`, slide previews and the Decks app. */
export const slidesStudio: StudioPreset = {
  name: 'Slides',
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
  stylesheet: slideStylesheet,
  previewExample: (node) =>
    slidesPack.types.has(node.type) ? previewSlide(node) : undefined,
  // One of each kind, so Home shows the pack's range at a glance.
  featured: [
    'titleSlide',
    'slideBulletList',
    'slideSplitLayout',
    'slidePipeline',
    'slideCode',
    'quoteSlide',
  ],
  apps: [
    {
      id: 'decks',
      title: 'Decks',
      description:
        'Whole presentations built from the slides pack, played one slide at a time.',
      icon: decksIcon,
      load: () => import('./decks_app'),
    },
  ],
};
