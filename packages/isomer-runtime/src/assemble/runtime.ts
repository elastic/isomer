/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveRenderContext } from '@elastic/isomer-sdk';

import { type HtmlSurface, htmlSurface } from '../surfaces/html';
import { type SnapshotSurface, snapshotSurface } from '../surfaces/snapshot';

import {
  assembleCoreRuntime,
  type CoreIsomerRuntime,
  type CoreIsomerRuntimeOptions,
  type CoreRuntimeSurfaces,
} from './core_runtime';
import type { FrameMap } from './frames';

/**
 * Options for {@link createIsomerRuntime}: the {@link CoreIsomerRuntimeOptions}
 * but `surfaces`, which this runtime fills itself. `TTheme` is the palette every
 * pack and frame agree on.
 */
export interface IsomerRuntimeOptions<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
> extends Omit<
  CoreIsomerRuntimeOptions<THostContext, TRenderContext, TTheme>,
  'surfaces'
> {
  /**
   * The documents the `snapshot` surface can draw, keyed by the name a render asks
   * for. Omit it and `surfaces.snapshot` is `undefined`. `TTheme` is inferred from
   * `packs` first, so a palette mismatch is reported against this field.
   */
  frames?: FrameMap<TTheme>;
  /** Frame used when a render names none; defaults to the sole entry. */
  defaultFrame?: string;
}

/**
 * One namespace per output format; each exposes `render` and `renderNode`
 * uniformly. `TSnapshot` is `SnapshotSurface` when the runtime was built with `frames`
 * and `undefined` when it was not; a runtime whose options are not statically
 * known carries the union. Every key but `html` is a `SurfaceName`; `html`
 * wraps the `react` output in a document and no node targets it.
 */
export interface RuntimeSurfaces<
  TRenderContext = PrimitiveRenderContext,
  TSnapshot extends SnapshotSurface | undefined = SnapshotSurface | undefined,
> extends CoreRuntimeSurfaces<TRenderContext> {
  html: HtmlSurface;
  /** A fixed-size render inside a frame, or `undefined` when the host supplied no frame. */
  snapshot: TSnapshot;
}

/**
 * What {@link createIsomerRuntime} returns: a {@link CoreIsomerRuntime} whose
 * surfaces add `html` and, with `frames`, `snapshot`.
 */
export interface IsomerRuntime<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
  TSnapshot extends SnapshotSurface | undefined = SnapshotSurface | undefined,
> extends CoreIsomerRuntime<THostContext, TRenderContext, TTheme> {
  /** One render surface per output format; `snapshot` is `undefined` without `frames`. */
  readonly surfaces: RuntimeSurfaces<TRenderContext, TSnapshot>;
}

/**
 * Builds an {@link IsomerRuntime} from primitive packs: a dispatcher,
 * composition validator/parser, view registry, and one render surface per
 * format. Passing `frames` is what makes `surfaces.snapshot` present, and the
 * signature says so: with `frames` it is `SnapshotSurface`, without it is
 * `undefined`, and a call whose options are not a literal gets the union.
 */
export interface CreateIsomerRuntime {
  <
    THostContext = unknown,
    TRenderContext = PrimitiveRenderContext,
    TTheme = never,
  >(
    options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme> & {
      frames: FrameMap<TTheme>;
    }
  ): IsomerRuntime<THostContext, TRenderContext, TTheme, SnapshotSurface>;
  <
    THostContext = unknown,
    TRenderContext = PrimitiveRenderContext,
    TTheme = never,
  >(
    options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme> & {
      frames?: undefined;
    }
  ): IsomerRuntime<THostContext, TRenderContext, TTheme, undefined>;
  <
    THostContext = unknown,
    TRenderContext = PrimitiveRenderContext,
    TTheme = never,
  >(
    options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme>
  ): IsomerRuntime<THostContext, TRenderContext, TTheme>;
}

// One implementation serves every overload; the cast is what lets the
// `frames` overload promise a present `snapshot`.
export const createIsomerRuntime: CreateIsomerRuntime = (<
  THostContext,
  TRenderContext,
  TTheme,
>(
  options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme>
): IsomerRuntime<THostContext, TRenderContext, TTheme> => {
  const {
    surfaces: { react, ...textSurfaces },
    registered,
    finish,
  } = assembleCoreRuntime(
    options,
    options.frames === undefined
      ? [htmlSurface]
      : [htmlSurface, snapshotSurface]
  );
  return finish({
    react,
    html: registered.html as HtmlSurface,
    ...textSurfaces,
    snapshot: registered.snapshot as SnapshotSurface | undefined,
  });
}) as CreateIsomerRuntime;

/**
 * {@link CreateIsomerRuntime} with `THostContext` fixed, as
 * {@link createIsomerRuntimeFor} returns it: the same three overloads, so
 * `frames` still decides whether `surfaces.snapshot` is present.
 */
export interface CreateIsomerRuntimeFor<THostContext> {
  <TRenderContext = PrimitiveRenderContext, TTheme = never>(
    options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme> & {
      frames: FrameMap<TTheme>;
    }
  ): IsomerRuntime<THostContext, TRenderContext, TTheme, SnapshotSurface>;
  <TRenderContext = PrimitiveRenderContext, TTheme = never>(
    options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme> & {
      frames?: undefined;
    }
  ): IsomerRuntime<THostContext, TRenderContext, TTheme, undefined>;
  <TRenderContext = PrimitiveRenderContext, TTheme = never>(
    options: IsomerRuntimeOptions<THostContext, TRenderContext, TTheme>
  ): IsomerRuntime<THostContext, TRenderContext, TTheme>;
}

/**
 * {@link createIsomerRuntime} bound to the host context views build with.
 * TypeScript infers all of a call's type arguments or none, so naming
 * `THostContext` on `createIsomerRuntime` itself resets `TTheme` to `never`
 * and refuses every frame; this form leaves the rest inferred.
 *
 * ```ts
 * const createRuntime = createIsomerRuntimeFor<Session>();
 * const runtime = createRuntime({ packs, frames: { card: cardFrame } });
 * ```
 */
export const createIsomerRuntimeFor = <
  THostContext,
>(): CreateIsomerRuntimeFor<THostContext> => createIsomerRuntime;
