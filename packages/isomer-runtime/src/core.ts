/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Imports modules, not the `assemble` and `surfaces` barrels, which reach `react-dom/server`.
export {
  type HostCapabilities,
  type PrimitiveDescriptions,
  type PropDescriptor,
  type RuntimeAuthoringContext,
  type RuntimeAuthoringOptions,
  type SurfaceSupport,
} from './assemble/authoring';
export {
  type CoreIsomerRuntime,
  type CoreIsomerRuntimeOptions,
  type CoreRuntimeSurfaces,
  createCoreIsomerRuntime,
} from './assemble/core_runtime';
export {
  type FrameMap,
  type FrameResolver,
  type NamedFrame,
} from './assemble/frames';
export { type RuntimeRendererOverrides } from './assemble/overrides';
export {
  type RegisteredSurfaces,
  type RuntimeSurfaceDefinition,
  type RuntimeSurfaceHost,
  defineRuntimeSurface,
} from './assemble/surface_definition';
export {
  type DefineViewOptions,
  type JsonSchema,
  type RegisteredView,
  type RegisteredViewSummary,
  type ViewBuildArgs,
  type ViewExample,
  type ViewInput,
  type ViewRegistry,
  type ViewResponse,
  defineView,
  isRegisteredViewInputError,
  RegisteredViewInputError,
} from './registry';

export type { SurfaceValidationErrorMode } from './surfaces/check_node';
export type { HtmlStyleAdapter } from './surfaces/html';
export type {
  MarkdownRenderNodeOptions,
  MarkdownRenderOptions,
  MarkdownSurface,
} from './surfaces/markdown';
export type {
  ReactRenderArgs,
  ReactRenderDefaults,
  ReactRenderNodeOptions,
  ReactRenderOptions,
  ReactSurface,
} from './surfaces/react';
export type {
  SlackRenderNodeOptions,
  SlackRenderOptions,
  SlackRenderResult,
  SlackSurface,
} from './surfaces/slack';
export type {
  TextRenderNodeOptions,
  TextRenderOptions,
  TextSurface,
} from './surfaces/text';
export {
  type IsomerErrorCode,
  ISOMER_ERROR_CODES,
  CompositionValidationError,
  isCompositionValidationError,
  isIsomerError,
  IsomerError,
} from '@elastic/isomer-sdk';
