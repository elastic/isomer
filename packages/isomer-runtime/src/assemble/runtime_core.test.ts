/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { defineView } from '../registry';

import {
  type CoreIsomerRuntime,
  createCoreIsomerRuntime,
  createIsomerRuntime,
  type IsomerRuntime,
} from './index';
import {
  drawingRuntime,
  notePrimitive,
  packOf,
  view,
} from './runtime.fixtures';

describe('createCoreIsomerRuntime', () => {
  it('builds every surface but html and snapshot, and reports only those', () => {
    const runtime = createCoreIsomerRuntime({
      packs: [packOf(notePrimitive)],
      formats: ['png'],
    });

    expect(Object.keys(runtime.surfaces)).toEqual([
      'react',
      'text',
      'markdown',
      'slack',
    ]);
    expect(runtime.getCapabilities()).toMatchObject({
      surfaces: ['react', 'text', 'markdown', 'slack'],
      formats: ['react', 'text', 'markdown', 'slack', 'png'],
    });
  });

  it('validates, parses, authors, and renders as the full runtime does', () => {
    const options = { packs: [packOf(notePrimitive)] };
    const core = createCoreIsomerRuntime(options);
    const full = createIsomerRuntime(options);
    const spec = { ...view('Shared'), title: 'Both' };
    const invalid = { type: 'view', body: [{ type: 'note' }] };

    expect(core.validate(spec)).toEqual(full.validate(spec));
    expect(core.validate(invalid as never)).toEqual(
      full.validate(invalid as never)
    );
    expect(core.parse(spec)).toEqual(full.parse(spec));
    expect(JSON.stringify(core.getAuthoringContext())).toBe(
      JSON.stringify(full.getAuthoringContext())
    );
    expect(core.getAuthoringContext().schemaFor(['note'])).toEqual(
      full.getAuthoringContext().schemaFor(['note'])
    );
    expect(core.surfaces.text.render(spec)).toBe(
      full.surfaces.text.render(spec)
    );
    expect(core.surfaces.markdown.render(spec)).toBe(
      full.surfaces.markdown.render(spec)
    );
    expect(core.surfaces.slack.render(spec)).toEqual(
      full.surfaces.slack.render(spec)
    );
    expect(renderToStaticMarkup(core.surfaces.react.render(spec))).toBe(
      renderToStaticMarkup(full.surfaces.react.render(spec))
    );
  });

  it('serves the views it was given', async () => {
    const runtime = createCoreIsomerRuntime({
      packs: [packOf(notePrimitive)],
      views: [
        defineView({
          id: 'greeting',
          title: 'Greeting',
          answers: ['say hello'],
          input: z.object({ name: z.string() }),
          build: ({ input }) => view(`Hello ${input.name}`),
        }),
      ],
    });

    const { composition } = await runtime.viewRegistry.request(
      'greeting',
      undefined,
      { name: 'core' }
    );
    expect(runtime.surfaces.text.render(composition)).toBe('Hello core');
  });

  it('refuses no packs as the full runtime does', () => {
    expect(() => createCoreIsomerRuntime({ packs: [] })).toThrow(
      expect.objectContaining({ name: 'IsomerError', code: 'EMPTY_PACKS' })
    );
  });

  it('is what a full runtime satisfies', () => {
    expectTypeOf<IsomerRuntime>().toExtend<CoreIsomerRuntime>();
    expectTypeOf(drawingRuntime(notePrimitive)).toExtend<CoreIsomerRuntime>();
  });
});
