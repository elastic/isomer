/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PdfInput, TakumiPdfBackend, TakumiPdfOptions } from './backend';
import { loadImagesOnce } from './pdf_engine';
import type { SnapshotOptions } from './render_png';
import {
  checkedForDrawing,
  type CheckedValidationResult,
  type ValidationResult,
} from './validation';

/**
 * The slice of `IsomerRuntime` this helper needs, declared structurally like
 * {@link PdfInput}. A runtime built with `frames` satisfies it.
 */
export interface PdfRuntime {
  validate(composition: unknown): CheckedValidationResult;
  surfaces: {
    snapshot: {
      renderPages(
        compositions: readonly unknown[],
        options?: SnapshotOptions & { onValidationError?: 'collect' | 'throw' }
      ): PdfInput;
    };
  };
}

/** Options for {@link renderPdf}. */
export interface RenderPdfOptions extends TakumiPdfOptions {
  /** Forwarded to `runtime.surfaces.snapshot.renderPages`, so every page shares one frame. */
  snapshot?: SnapshotOptions;
}

/** What {@link renderPdf} resolves to: the bytes, the page count and size, and one finding set per composition. */
export interface RenderPdfResult {
  pdf: Buffer;
  pageCount: number;
  width: number;
  height: number;
  /** One per composition, in order. */
  validations: ValidationResult[];
}

/**
 * Validates, renders, and writes a deck as one PDF in one call, a page per
 * composition.
 *
 * Every composition the schema accepts is rendered, even an invalid one:
 * `validations` is how a caller finds out, rather than a thrown error. What is drawn is the copy
 * validation checked. Validation runs twice, once here and once inside
 * `renderPages`, which discards its own result. An empty deck throws the
 * runtime's `EMPTY_PAGES`. Under a frame that sizes to content, the backend's
 * `fitPages` sizes every page to the tallest, and `height` reports it.
 */
export const renderPdf = async (
  runtime: PdfRuntime,
  deck: readonly unknown[],
  backend: TakumiPdfBackend,
  { snapshot, ...options }: RenderPdfOptions = {}
): Promise<RenderPdfResult> => {
  const pages = deck.map((composition) =>
    checkedForDrawing('renderPdf', runtime.validate(composition))
  );
  const validations = pages.map(({ validation }) => validation);
  const estimated = runtime.surfaces.snapshot.renderPages(
    pages.map(({ checked }) => checked),
    {
      ...snapshot,
      onValidationError: 'collect',
    }
  );
  const { images } = options;
  const shared =
    images === undefined
      ? options
      : { ...options, images: loadImagesOnce(images) };
  const rendered = backend.fitPages
    ? await backend.fitPages(estimated, shared)
    : estimated;
  const pdf = await backend.pdf(rendered, shared);
  return {
    pdf,
    pageCount: rendered.pages.length,
    width: rendered.width,
    height: rendered.height,
    validations,
  };
};
