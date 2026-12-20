/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { ImageInput, PdfInput } from './backend';

export const input = (css: string): ImageInput => ({
  html: '<div class="box">Ag</div>',
  css,
  width: 64,
  height: 32,
});

export const pages = (
  texts: readonly string[],
  css = '.box { background: #ff0000; }'
): PdfInput => ({
  pages: texts.map((text) => ({
    html: renderToStaticMarkup(
      createElement('div', { className: 'box' }, text)
    ),
  })),
  css,
  width: 64,
  height: 32,
});

export const stable = { metadata: { creationDate: '2026-01-01T00:00:00' } };

/** Tiny PNG bytes, for `images`. */
export const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
