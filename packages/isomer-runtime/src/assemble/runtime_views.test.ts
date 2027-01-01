/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import {
  defineView,
  type RegisteredView,
  type ViewBuildArgs,
  type ViewInput,
} from '../registry';
import { htmlSurface, type SnapshotSurface } from '../surfaces';

import {
  createCoreIsomerRuntime,
  createCoreIsomerRuntimeFor,
  createIsomerRuntime,
  createIsomerRuntimeFor,
} from './index';
import {
  notePrimitive,
  packOf,
  snapshotPackOf,
  testFrame,
  view,
} from './runtime.fixtures';

describe('createIsomerRuntime', () => {
  it('registers, lists, and requests views through the runtime view registry', async () => {
    const runtime = createIsomerRuntime({
      packs: [packOf(notePrimitive)],
      views: [
        defineView({
          id: 'test.note-view',
          title: 'Note view',
          description: 'A registered note view.',
          answers: ['Show a note'],
          input: z.object({ text: z.string() }),
          build: ({ input }) => view(input.text),
        }),
      ],
    });

    expect(runtime.viewRegistry.list()).toEqual([
      expect.objectContaining({ id: 'test.note-view', title: 'Note view' }),
    ]);
    expect(runtime.viewRegistry.get('test.note-view')).toMatchObject({
      id: 'test.note-view',
    });

    const response = await runtime.viewRegistry.request(
      'test.note-view',
      undefined,
      { text: 'From registry' }
    );
    expect(response.validation).toMatchObject({ valid: true });
    expect(response.composition.body).toEqual([
      { type: 'note', text: 'From registry' },
    ]);

    await expect(
      runtime.viewRegistry.request('test.note-view', undefined, {
        text: 42,
      })
    ).rejects.toMatchObject({
      name: 'RegisteredViewInputError',
      code: 'VIEW_INPUT_INVALID',
    });

    expect(() =>
      runtime.viewRegistry.register({
        id: 'test.note-view',
        title: 'Duplicate',
        description: 'Duplicate registration.',
        answers: ['x'],
        build: () => view('duplicate'),
      })
    ).toThrow('View "test.note-view" is already registered');

    await expect(
      runtime.viewRegistry.request('test.missing-view', undefined)
    ).rejects.toThrow('Unknown view "test.missing-view"');
  });

  it('passes raw input through for views without a schema', async () => {
    const runtime = createIsomerRuntime({
      packs: [packOf(notePrimitive)],
      views: [
        {
          id: 'test.untyped-view',
          title: 'Untyped view',
          description: 'A view without an input schema.',
          answers: ['Show untyped view'],
          build: ({ input }) => view(JSON.stringify(input)),
        },
      ],
    });

    const response = await runtime.viewRegistry.request(
      'test.untyped-view',
      undefined,
      { anything: true }
    );
    expect(response.composition.body).toEqual([
      { type: 'note', text: JSON.stringify({ anything: true }) },
    ]);
  });
});

describe('a typed host context', () => {
  interface Session {
    userId: string;
  }

  const sessionView = defineView<Session>({
    id: 'test.session',
    title: 'Session',
    answers: [],
    build: ({ context }) => view(context.userId),
  });

  it('is named alone through createIsomerRuntimeFor, leaving the theme inferred', async () => {
    const createRuntime = createIsomerRuntimeFor<Session>();
    const runtime = createRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: testFrame },
    });
    expectTypeOf(runtime.surfaces.snapshot).toEqualTypeOf<SnapshotSurface>();
    expectTypeOf(
      createRuntime({ packs: [packOf(notePrimitive)] }).surfaces.snapshot
    ).toEqualTypeOf<undefined>();

    runtime.viewRegistry.register(sessionView);
    runtime.viewRegistry.register(
      defineView({
        id: 'test.inline',
        title: 'Inline',
        answers: [],
        build: ({ context }) => {
          expectTypeOf(context).toEqualTypeOf<Session>();
          return view(context.userId);
        },
      })
    );
    expectTypeOf(runtime.viewRegistry.request)
      .parameter(1)
      .toEqualTypeOf<Session>();
    const response = await runtime.viewRegistry.request('test.session', {
      userId: 'ada',
    });
    expect(response.composition.body).toEqual([{ type: 'note', text: 'ada' }]);

    // @ts-expect-error Naming the context positionally resets `TTheme` to `never`.
    createIsomerRuntime<Session>({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: testFrame },
    });
  });

  it('is named alone through createCoreIsomerRuntimeFor, keeping registered surfaces', () => {
    const runtime = createCoreIsomerRuntimeFor<Session>()({
      packs: [packOf(notePrimitive)],
      surfaces: [htmlSurface],
    });
    expectTypeOf(runtime.surfaces).toHaveProperty('html');
    expectTypeOf(runtime.viewRegistry.request)
      .parameter(1)
      .toEqualTypeOf<Session>();
    expect(Object.keys(runtime.surfaces)).toContain('html');
  });

  it('fits views with different inputs in one list', () => {
    const byId = defineView<Session, { id: string }>({
      id: 'test.by-id',
      title: 'By id',
      answers: [],
      input: z.object({ id: z.string() }),
      build: ({ context, input }) => view(`${context.userId}:${input.id}`),
    });
    const views: RegisteredView<Session>[] = [sessionView, byId];
    const runtime = createIsomerRuntimeFor<Session>()({
      packs: [packOf(notePrimitive)],
      views,
    });
    expect(runtime.viewRegistry.list()).toHaveLength(2);
  });

  it('is fixed by views passed in options', () => {
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: testFrame },
      views: [sessionView],
    });
    expectTypeOf(runtime.viewRegistry.request)
      .parameter(1)
      .toEqualTypeOf<Session>();
  });

  it('refuses a typed view registered on a runtime built without one', () => {
    const runtime = createCoreIsomerRuntime({ packs: [packOf(notePrimitive)] });
    // @ts-expect-error `unknown` does not satisfy the view's `Session`.
    runtime.viewRegistry.register(sessionView);
    runtime.viewRegistry.register({
      id: 'test.plain',
      title: 'Plain',
      description: 'Plain',
      answers: [],
      // @ts-expect-error A plain view's `build` is held to the same context.
      build: ({ context }: ViewBuildArgs<Session, ViewInput>) =>
        view(context.userId),
    });
    runtime.viewRegistry.register(
      defineView({
        id: 'test.any',
        title: 'Any',
        answers: [],
        build: () => view('x'),
      })
    );
    expect(runtime.viewRegistry.list().map(({ id }) => id)).toEqual([
      'test.session',
      'test.plain',
      'test.any',
    ]);
  });
});
