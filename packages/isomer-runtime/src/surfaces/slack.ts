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
  renderSlackEnvelope,
  type SlackEnvelopeDispatcher,
  type SlackEnvelopeOptions,
  type SlackEnvelopeResult,
} from '@elastic/isomer-sdk/slack';

import {
  checkNode,
  type SurfaceValidationErrorMode,
  surfaceValidationMode,
} from './check_node';

/** {@link SlackEnvelopeOptions} plus the surface's validation posture. */
export interface SlackRenderOptions extends SlackEnvelopeOptions {
  /** Defaults to `'throw'`: a payload about to be posted carries no findings. `'ignore'` renders past the findings the schema does not raise, and discards them. */
  onValidationError?: SurfaceValidationErrorMode;
}

/** Options for {@link SlackSurface.renderNode}: {@link SlackRenderOptions} without a heading, which a lone node lacks. */
export type SlackRenderNodeOptions = Omit<SlackRenderOptions, 'heading'>;

/** What `render` and `renderNode` return: fallback `text`, `blocks` fitted to Slack's limits, the `assets` the host uploads first, and `withoutNativeBlocks` to post when Slack refuses a native block. */
export type SlackRenderResult = SlackEnvelopeResult;

/** Renders a composition or node to Slack Block Kit blocks. */
export interface SlackSurface {
  /** Always `true`: this surface validates the composition and renders the copy it checked, never the caller's value. */
  readonly validating: true;
  /** Renders a full composition to a Slack message (blocks, fallback text, assets). */
  render(
    composition: Composition,
    options?: SlackRenderOptions
  ): SlackRenderResult;
  /**
   * Renders a single primitive node as a Slack message of its own: the same
   * `{ text, blocks, assets }` as `render`, so a picture node reaches the host
   * as an upload request when `collectAssets` is set.
   */
  renderNode(
    node: PrimitiveNode,
    options?: SlackRenderNodeOptions
  ): SlackRenderResult;
}

/** Creates the `slack` {@link RuntimeSurfaces} entry. */
export const createSlackSurface = (
  dispatcher: SlackEnvelopeDispatcher<PrimitiveNode>,
  validate: (composition: Composition) => CheckedValidationResult
): SlackSurface => ({
  validating: true,
  render: (composition, options = {}) => {
    const mode = surfaceValidationMode('slack', options.onValidationError);
    const checked = compositionToRender(validate(composition), mode);
    return renderSlackEnvelope(checked, dispatcher, options);
  },
  renderNode: (node, options = {}) =>
    renderSlackEnvelope(
      checkNode(
        validate,
        node,
        surfaceValidationMode('slack', options.onValidationError)
      ).composition,
      dispatcher,
      options
    ),
});
