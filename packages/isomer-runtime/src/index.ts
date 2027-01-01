/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  type CreateIsomerRuntime,
  type CreateIsomerRuntimeFor,
  type FrameMap,
  type FrameResolver,
  type HostCapabilities,
  type IsomerRuntime,
  type IsomerRuntimeOptions,
  type NamedFrame,
  type PrimitiveDescriptions,
  type PropDescriptor,
  type RuntimeAuthoringContext,
  type RuntimeAuthoringOptions,
  type RuntimeRendererOverrides,
  type RuntimeSurfaces,
  type SurfaceSupport,
  createIsomerRuntime,
  createIsomerRuntimeFor,
} from './assemble';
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

export type {
  HTMLRenderOptions,
  HTMLRenderResult,
  HTMLStyleAdapter,
  HtmlSurface,
} from './surfaces/html';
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
  SnapshotHeightWarning,
  SnapshotPage,
  SnapshotPagesResult,
  SnapshotRenderNodeOptions,
  SnapshotRenderOptions,
  SnapshotRenderResult,
  SnapshotSurface,
} from './surfaces/snapshot';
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
