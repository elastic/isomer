/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CheckedValidationResult,
  Composition,
  PrimitiveNode,
} from '@elastic/isomer-sdk';
import { compositionToRender } from '@elastic/isomer-sdk';
import {
  type MarkdownEnvelopeDispatcher,
  type MarkdownEnvelopeOptions,
  renderMarkdownEnvelope,
} from '@elastic/isomer-sdk/markdown';

import {
  checkNode,
  type SurfaceValidationErrorMode,
  surfaceValidationMode,
} from './check_node';

/** {@link MarkdownEnvelopeOptions} plus the surface's validation posture. */
export interface MarkdownRenderOptions extends MarkdownEnvelopeOptions {
  /** Defaults to `'throw'`: a string has nowhere to carry findings. `'ignore'` renders past the findings the schema does not raise, and discards them. */
  onValidationError?: SurfaceValidationErrorMode;
}

/** Options for {@link MarkdownSurface.renderNode}: a lone node has no heading to draw. */
export type MarkdownRenderNodeOptions = Omit<MarkdownRenderOptions, 'heading'>;

/** Renders a composition or node to Markdown. */
export interface MarkdownSurface {
  /** Always `true`: this surface validates the composition and renders the copy it checked, never the caller's value. */
  readonly validating: true;
  /** Renders a full composition to Markdown. */
  render(composition: Composition, options?: MarkdownRenderOptions): string;
  /** Renders a single primitive node to Markdown. */
  renderNode(node: PrimitiveNode, options?: MarkdownRenderNodeOptions): string;
}

/** Creates the `markdown` {@link RuntimeSurfaces} entry. */
export const createMarkdownSurface = (
  dispatcher: MarkdownEnvelopeDispatcher<PrimitiveNode>,
  validate: (composition: Composition) => CheckedValidationResult
): MarkdownSurface => ({
  validating: true,
  render: (composition, options = {}) => {
    const mode = surfaceValidationMode('markdown', options.onValidationError);
    const checked = compositionToRender(validate(composition), mode);
    return renderMarkdownEnvelope(checked, dispatcher, options);
  },
  renderNode: (node, { onValidationError, baseUrl } = {}) =>
    dispatcher.renderMarkdown(
      checkNode(
        validate,
        node,
        surfaceValidationMode('markdown', onValidationError)
      ).node,
      baseUrl === undefined ? {} : { baseUrl }
    ),
});
