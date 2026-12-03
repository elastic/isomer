/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  bindFrame,
  type BoundFrame,
  type Frame,
  IsomerError,
  type PrimitiveRenderContext,
} from '@elastic/isomer-sdk';

import {
  createHtmlSurface,
  createSnapshotSurface,
  type HtmlSurface,
  type SnapshotSurface,
} from '../surfaces';

import {
  assembleCoreRuntime,
  type CoreIsomerRuntime,
  type CoreIsomerRuntimeOptions,
  type CoreRuntimeSurfaces,
  resolveRuntimeStyling,
} from './core_runtime';

/** The frames a runtime can draw with, keyed by the name a render asks for. */
export type FrameMap<TTheme> = Readonly<Record<string, Frame<TTheme>>>;

/**
 * Options for {@link createIsomerRuntime}: the {@link CoreIsomerRuntimeOptions}
 * and the frames the `snapshot` surface draws. `TTheme` is the palette every
 * pack and frame agree on.
 */
export interface IsomerRuntimeOptions<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
> extends CoreIsomerRuntimeOptions<THostContext, TRenderContext, TTheme> {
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
  const styleAdapter = resolveRuntimeStyling(options);
  const frames = bindFrames(options.frames);
  const defaultFrame = resolveDefaultFrame(
    options.frames && frames,
    options.defaultFrame
  );
  const {
    dispatcher,
    validate,
    enhancements,
    defaultAriaLabel,
    surfaces,
    finish,
  } = assembleCoreRuntime(options, styleAdapter);
  const { react, ...textSurfaces } = surfaces;
  return finish({
    react,
    html: createHtmlSurface(
      dispatcher,
      validate,
      styleAdapter,
      enhancements,
      defaultAriaLabel
    ),
    ...textSurfaces,
    snapshot:
      defaultFrame === undefined
        ? undefined
        : createSnapshotSurface(
            dispatcher,
            validate,
            (name) => {
              const resolved = name ?? defaultFrame;
              const frame = frameAt(frames, resolved);
              if (frame === undefined) {
                const registered = Object.keys(frames)
                  .map((frameName) => `"${frameName}"`)
                  .join(', ');
                throw new IsomerError(
                  'UNKNOWN_FRAME',
                  `runtime: no frame named "${resolved}" (have ${registered})`
                );
              }
              return { name: resolved, frame };
            },
            styleAdapter
          ),
  });
}) as CreateIsomerRuntime;

const bindFrames = <TTheme>(
  frames: FrameMap<TTheme> | undefined
): Readonly<Record<string, BoundFrame>> =>
  Object.fromEntries(
    Object.entries(frames ?? {}).map(([name, value]) => [
      name,
      bindFrame(value),
    ])
  );

/**
 * Own-property lookup: `frames` is caller-supplied, so a truthiness check would
 * treat `'constructor'` as a frame and fail later as an unrelated `TypeError`.
 */
const frameAt = (
  frames: Readonly<Record<string, BoundFrame>>,
  name: string
): BoundFrame | undefined =>
  Object.hasOwn(frames, name) ? frames[name] : undefined;

/**
 * Picks the frame a render uses when it names none.
 *
 * Defaulted rather than required for the one-frame case. Returns `undefined`
 * only when `frames` was omitted, which is what leaves the `snapshot` surface off;
 * an empty map throws, since the overloads type it as present.
 */
const resolveDefaultFrame = (
  frames: Readonly<Record<string, BoundFrame>> | undefined,
  requested: string | undefined
): string | undefined => {
  if (frames === undefined) {
    if (requested !== undefined) {
      throw new IsomerError(
        'UNKNOWN_FRAME',
        `runtime: defaultFrame "${requested}" was given but no frames were supplied`
      );
    }
    return undefined;
  }
  const names = Object.keys(frames);
  if (names.length === 0) {
    throw new IsomerError(
      'EMPTY_FRAMES',
      'runtime: frames is empty; omit it to build a runtime without the snapshot surface'
    );
  }
  if (requested !== undefined) {
    if (frameAt(frames, requested) === undefined) {
      throw new IsomerError(
        'UNKNOWN_FRAME',
        `runtime: defaultFrame "${requested}" is not one of the supplied frames (${names
          .map((name) => `"${name}"`)
          .join(', ')})`
      );
    }
    return requested;
  }
  if (names.length > 1) {
    throw new IsomerError(
      'AMBIGUOUS_FRAME',
      `runtime: ${names.length} frames supplied (${names
        .map((name) => `"${name}"`)
        .join(', ')}), so defaultFrame is required`
    );
  }
  return names[0];
};
