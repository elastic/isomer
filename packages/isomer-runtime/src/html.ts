/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The `html` surface a core runtime registers; this entry loads `react-dom/server`.
export {
  type HTMLRenderOptions,
  type HTMLRenderResult,
  type HtmlSurface,
  htmlSurface,
} from './surfaces/html';
