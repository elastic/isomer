/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CheckedValidationResult,
  Composition,
  EnhancementDefinition,
  PrimitiveDispatcher,
  PrimitiveNode,
  PrimitiveRenderContext,
  PrimitiveStyleCollector,
} from '@elastic/isomer-sdk';
import type { HTMLStyleAdapter } from '@elastic/isomer-sdk/html';

import type { RuntimePackTypes } from '../pack_types';

import type { FrameResolver } from './frames';

/** What a {@link RuntimeSurfaceDefinition} builds its surface from: the runtime's own parts. */
export interface RuntimeSurfaceHost<TRenderContext = PrimitiveRenderContext> {
  readonly dispatcher: PrimitiveDispatcher<
    PrimitiveNode,
    RuntimePackTypes<TRenderContext>
  >;
  readonly validate: (composition: Composition) => CheckedValidationResult;
  readonly styleAdapter:
    | HTMLStyleAdapter<PrimitiveNode, PrimitiveStyleCollector, TRenderContext>
    | undefined;
  readonly enhancements: readonly EnhancementDefinition[];
  readonly defaultAriaLabel: string;
  /** Resolves a render's frame; `undefined` when the host passed no `frames`. */
  readonly frameFor: FrameResolver | undefined;
}

/**
 * A surface a core runtime adds from an entry of its own, such as `htmlSurface`
 * from `@elastic/isomer-runtime/html`, so a runtime that does not register it
 * never loads what it imports.
 */
export interface RuntimeSurfaceDefinition<
  TName extends string = string,
  TSurface = unknown,
> {
  /** The key the surface takes on `runtime.surfaces`. */
  readonly name: TName;
  /** Builds the surface once, when the runtime is created. */
  create<TRenderContext>(host: RuntimeSurfaceHost<TRenderContext>): TSurface;
}

/** `runtime.surfaces` entries for `TDefinitions`, keyed by each definition's `name`. */
export type RegisteredSurfaces<
  TDefinitions extends readonly RuntimeSurfaceDefinition[],
> = {
  readonly [
    TDefinition in TDefinitions[number] as TDefinition['name']
  ]: TDefinition extends RuntimeSurfaceDefinition<string, infer TSurface>
    ? TSurface
    : never;
};
