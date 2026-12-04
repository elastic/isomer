/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  type HeightMode,
  type ImageInput,
  type LayoutBox,
  type PdfInput,
  type TakumiBackend,
  type TakumiImageBackend,
  type TakumiImageBackendOptions,
  type TakumiMeasuringBackend,
  type TakumiPdfBackend,
  type TakumiPdfMetadata,
  type TakumiPdfOptions,
  type TakumiRenderOptions,
  RASTER_OVER_BUDGET,
  TAKUMI_FORMATS,
  createTakumiImageBackend,
} from './backend';
export { PDF_ENGINE_CLOSED } from './pdf_engine';
export {
  type PdfRuntime,
  type RenderPdfOptions,
  type RenderPdfResult,
  renderPdf,
} from './render_pdf';
export {
  type PngRuntime,
  type RenderPngOptions,
  type RenderPngResult,
  type SnapshotOptions,
  renderPng,
} from './render_png';
export type {
  CheckedValidationResult,
  PngCheckedValidationResult,
  PngValidationResult,
  ValidationResult,
} from './validation';
export type { Font, FontDetails, FontLoader } from '@takumi-rs/core';
export type { ImagesInput } from 'takumi-pdf';
