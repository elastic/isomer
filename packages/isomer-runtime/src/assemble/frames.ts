/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type Frame, IsomerError } from '@elastic/isomer-sdk';
import { bindFrame, type BoundFrame } from '@elastic/isomer-sdk/assembly';

/** The frames a runtime can draw with, keyed by the name a render asks for. */
export type FrameMap<TTheme> = Readonly<Record<string, Frame<TTheme>>>;

/**
 * A frame together with the name the host registered it under.
 */
export interface NamedFrame {
  readonly name: string;
  readonly frame: BoundFrame;
}

/** Resolves the frame a render names, or the default when it names none. */
export type FrameResolver = (name: string | undefined) => NamedFrame;

/**
 * Binds `frames` and checks `defaultFrame` against them. Returns `undefined`
 * only when `frames` was omitted.
 */
export const createFrameResolver = <TTheme>(
  frames: FrameMap<TTheme> | undefined,
  requestedDefault: string | undefined
): FrameResolver | undefined => {
  const bound = bindFrames(frames);
  const defaultFrame = resolveDefaultFrame(frames && bound, requestedDefault);
  if (defaultFrame === undefined) {
    return undefined;
  }
  return (name) => {
    const resolved = name ?? defaultFrame;
    const frame = frameAt(bound, resolved);
    if (frame === undefined) {
      const registered = Object.keys(bound)
        .map((frameName) => `"${frameName}"`)
        .join(', ');
      throw new IsomerError(
        'UNKNOWN_FRAME',
        `runtime: no frame named "${resolved}" (have ${registered})`
      );
    }
    return { name: resolved, frame };
  };
};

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
