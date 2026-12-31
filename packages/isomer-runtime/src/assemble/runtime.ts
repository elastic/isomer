/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AnyPrimitivePack,
  PackNode,
  PrimitiveNode,
  PrimitiveRenderContext,
} from '@elastic/isomer-sdk';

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
 * pack and frame agree on, and `TNode` the union of the nodes the packs declare.
 */
export interface IsomerRuntimeOptions<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
  TNode extends PrimitiveNode = PrimitiveNode,
> extends Omit<
  CoreIsomerRuntimeOptions<
    THostContext,
    TRenderContext,
    TTheme,
    readonly [],
    TNode
  >,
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
  TSnapshot extends SnapshotSurface<TNode> | undefined =
    | SnapshotSurface<PrimitiveNode>
    | undefined,
  TNode extends PrimitiveNode = PrimitiveNode,
> extends CoreRuntimeSurfaces<TRenderContext, TNode> {
  html: HtmlSurface<TNode>;
  /** A fixed-size render inside a frame, or `undefined` when the host supplied no frame. */
  snapshot: TSnapshot;
}

/**
 * What {@link createIsomerRuntime} returns: a {@link CoreIsomerRuntime} whose
 * surfaces add `html` and, with `frames`, `snapshot`. `TNode` is as on
 * {@link CoreIsomerRuntime}.
 */
export interface IsomerRuntime<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
  TSnapshot extends SnapshotSurface<TNode> | undefined =
    | SnapshotSurface<PrimitiveNode>
    | undefined,
  TNode extends PrimitiveNode = PrimitiveNode,
> extends CoreIsomerRuntime<
  THostContext,
  TRenderContext,
  TTheme,
  Record<never, never>,
  TNode
> {
  /** One render surface per output format; `snapshot` is `undefined` without `frames`. */
  readonly surfaces: RuntimeSurfaces<TRenderContext, TSnapshot, TNode>;
}

/**
 * Builds an {@link IsomerRuntime} from primitive packs: a dispatcher,
 * composition validator/parser, view registry, and one render surface per
 * format. Passing `frames` is what makes `surfaces.snapshot` present, and the
 * signature says so: with `frames` it is `SnapshotSurface`, without it is
 * `undefined`, and a call whose options are not a literal gets the union.
 * Its compositions are typed with the union of the nodes `packs` declare.
 */
export interface CreateIsomerRuntime {
  <
    THostContext = unknown,
    TRenderContext = PrimitiveRenderContext,
    TTheme = never,
    TPacks extends readonly AnyPrimitivePack[] = readonly AnyPrimitivePack[],
  >(
    options: IsomerRuntimeOptions<
      THostContext,
      TRenderContext,
      TTheme,
      PackNode<TPacks[number]>
    > & {
      packs: TPacks;
      frames: FrameMap<TTheme>;
    }
  ): IsomerRuntime<
    THostContext,
    TRenderContext,
    TTheme,
    SnapshotSurface<PackNode<TPacks[number]>>,
    PackNode<TPacks[number]>
  >;
  <
    THostContext = unknown,
    TRenderContext = PrimitiveRenderContext,
    TTheme = never,
    TPacks extends readonly AnyPrimitivePack[] = readonly AnyPrimitivePack[],
  >(
    options: IsomerRuntimeOptions<
      THostContext,
      TRenderContext,
      TTheme,
      PackNode<TPacks[number]>
    > & {
      packs: TPacks;
      frames?: undefined;
    }
  ): IsomerRuntime<
    THostContext,
    TRenderContext,
    TTheme,
    undefined,
    PackNode<TPacks[number]>
  >;
  <
    THostContext = unknown,
    TRenderContext = PrimitiveRenderContext,
    TTheme = never,
    TPacks extends readonly AnyPrimitivePack[] = readonly AnyPrimitivePack[],
  >(
    options: IsomerRuntimeOptions<
      THostContext,
      TRenderContext,
      TTheme,
      PackNode<TPacks[number]>
    > & { packs: TPacks }
  ): IsomerRuntime<
    THostContext,
    TRenderContext,
    TTheme,
    | SnapshotSurface<PackNode<TPacks[number]>>
    | undefined,
    PackNode<TPacks[number]>
  >;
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
