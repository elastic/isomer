/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';

import { defineView } from '../registry';
import {
  type HtmlSurface,
  htmlSurface,
  type SnapshotSurface,
  snapshotSurface,
} from '../surfaces';

import { createCoreIsomerRuntimeFor } from './core_runtime';
import { createIsomerRuntime, createIsomerRuntimeFor } from './index';
import {
  notePrimitive,
  packOf,
  snapshotPackOf,
  testFrame,
  view,
} from './runtime.fixtures';

interface Session {
  userId: string;
}

const sessionView = defineView<Session>({
  id: 'session',
  title: 'Session',
  answers: ['who is signed in'],
  build: ({ context }) => view(context.userId),
});

describe('createIsomerRuntimeFor', () => {
  it('fixes the host context and still infers the theme from the packs and frames', () => {
    const runtime = createIsomerRuntimeFor<Session>()({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: testFrame },
    });

    expectTypeOf(runtime.surfaces.snapshot).toEqualTypeOf<SnapshotSurface>();
    expectTypeOf(runtime.viewRegistry.request)
      .parameter(1)
      .toEqualTypeOf<Session>();
    expect(runtime.surfaces.snapshot.render(view('framed'))).toMatchObject({
      width: 600,
    });
  });

  it('is the trap it replaces: naming the host context alone resets the theme', () => {
    // A never-called function: only the type check matters here.
    const positional = () =>
      // @ts-expect-error TTheme falls back to never, so Frame<string> is refused.
      createIsomerRuntime<Session>({
        packs: [snapshotPackOf(notePrimitive)],
        frames: { card: testFrame },
      });
    expect(positional).toBeTypeOf('function');
  });

  it('types snapshot as absent without frames', () => {
    const runtime = createIsomerRuntimeFor<Session>()({
      packs: [packOf(notePrimitive)],
    });

    expectTypeOf(runtime.surfaces.snapshot).toEqualTypeOf<undefined>();
    expect(runtime.surfaces.snapshot).toBeUndefined();
  });

  it('checks a view registered later against the host context', async () => {
    const runtime = createIsomerRuntimeFor<Session>()({
      packs: [packOf(notePrimitive)],
    });
    runtime.viewRegistry.register(sessionView);

    const wrongContext = () =>
      // @ts-expect-error { nope: number } is not a Session.
      runtime.viewRegistry.request('session', { nope: 1 });
    expect(wrongContext).toBeTypeOf('function');

    const response = await runtime.viewRegistry.request('session', {
      userId: 'ada',
    });
    expect(response.composition.body).toEqual([{ type: 'note', text: 'ada' }]);
  });

  it('returns createIsomerRuntime itself', () => {
    expect(createIsomerRuntimeFor<Session>()).toBe(createIsomerRuntime);
  });
});

describe('createCoreIsomerRuntimeFor', () => {
  it('fixes the host context and keeps the registered surfaces typed', () => {
    const runtime = createCoreIsomerRuntimeFor<Session>()({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: testFrame },
      surfaces: [htmlSurface, snapshotSurface],
    });

    expectTypeOf(runtime.surfaces.html).toEqualTypeOf<HtmlSurface>();
    expectTypeOf(runtime.surfaces.snapshot).toEqualTypeOf<SnapshotSurface>();
    expectTypeOf(runtime.viewRegistry.request)
      .parameter(1)
      .toEqualTypeOf<Session>();
    expect(runtime.getCapabilities().surfaces).toEqual([
      'react',
      'text',
      'markdown',
      'slack',
      'html',
      'snapshot',
    ]);
  });

  it('checks a view registered later against the host context', async () => {
    const runtime = createCoreIsomerRuntimeFor<Session>()({
      packs: [packOf(notePrimitive)],
    });
    runtime.viewRegistry.register(sessionView);

    const wrongContext = () =>
      // @ts-expect-error { nope: number } is not a Session.
      runtime.viewRegistry.request('session', { nope: 1 });
    expect(wrongContext).toBeTypeOf('function');

    const response = await runtime.viewRegistry.request('session', {
      userId: 'grace',
    });
    expect(response.composition.body).toEqual([
      { type: 'note', text: 'grace' },
    ]);
  });
});
