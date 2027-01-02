/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import {
  definePrimitive,
  definePrimitivePack,
  type PrimitiveNode,
  type PrimitiveRenderContext,
} from '@elastic/isomer-sdk';
import { fromNodeChildren } from '@elastic/isomer-sdk/author';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';

import { defineView } from '../registry';
import {
  type HtmlSurface,
  htmlSurface,
  type SnapshotSurface,
  snapshotSurface,
} from '../surfaces';

import {
  type CoreIsomerRuntime,
  type CoreIsomerRuntimeOptions,
  createCoreIsomerRuntime,
  createIsomerRuntime,
  type IsomerRuntime,
} from './index';
import {
  boldPrimitive,
  drawingRuntime,
  holderPrimitive,
  notePrimitive,
  packOf,
  plainPrimitive,
  snapshotPackOf,
  testFrame,
  view,
  wrapPrimitive,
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

  it('adds the html and snapshot surfaces it registers, rendering as the full runtime does', () => {
    const options = {
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: testFrame },
    };
    const core = createCoreIsomerRuntime({
      ...options,
      surfaces: [htmlSurface, snapshotSurface],
    });
    const full = createIsomerRuntime(options);
    const spec = { ...view('Shared'), title: 'Both' };

    expectTypeOf(core.surfaces.html).toEqualTypeOf<HtmlSurface>();
    expectTypeOf(core.surfaces.snapshot).toEqualTypeOf<SnapshotSurface>();
    expect(core.getCapabilities().surfaces).toEqual([
      'react',
      'text',
      'markdown',
      'slack',
      'html',
      'snapshot',
    ]);
    expect(core.surfaces.html.render(spec)).toEqual(
      full.surfaces.html.render(spec)
    );
    const { element: _core, ...coreShot } = core.surfaces.snapshot.render(spec);
    const { element: _full, ...fullShot } = full.surfaces.snapshot.render(spec);
    expect(coreShot).toEqual(fullShot);
  });

  it('leaves out what it does not register, though it checks the frames it is given', () => {
    const runtime = createCoreIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: testFrame },
      surfaces: [htmlSurface],
    });

    expect(Object.keys(runtime.surfaces)).toEqual([
      'react',
      'text',
      'markdown',
      'slack',
      'html',
    ]);
    // @ts-expect-error -- `snapshot` was not registered.
    expect(runtime.surfaces.snapshot).toBeUndefined();
    expect(() =>
      createCoreIsomerRuntime({
        packs: [snapshotPackOf(notePrimitive)],
        frames: { card: testFrame },
        defaultFrame: 'slide',
      })
    ).toThrow(
      expect.objectContaining({ name: 'IsomerError', code: 'UNKNOWN_FRAME' })
    );
  });

  it('refuses snapshot without frames, and a surface registered twice', () => {
    expect(() =>
      createCoreIsomerRuntime({
        packs: [packOf(notePrimitive)],
        surfaces: [snapshotSurface],
      })
    ).toThrow(
      expect.objectContaining({ name: 'IsomerError', code: 'EMPTY_FRAMES' })
    );
    expect(() =>
      createCoreIsomerRuntime({
        packs: [packOf(notePrimitive)],
        surfaces: [htmlSurface, htmlSurface],
      })
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'DUPLICATE_SURFACE',
        message: 'runtime: surface "html" is registered more than once',
      })
    );
    expect(() =>
      createCoreIsomerRuntime({
        packs: [packOf(notePrimitive)],
        surfaces: [{ name: 'text', create: () => ({}) }],
      })
    ).toThrow(expect.objectContaining({ code: 'DUPLICATE_SURFACE' }));
  });

  it('forwards annotated options through a wrapper that names its type arguments', () => {
    const wrap = (
      options: CoreIsomerRuntimeOptions<unknown, PrimitiveRenderContext>
    ): CoreIsomerRuntime<unknown, PrimitiveRenderContext> =>
      createCoreIsomerRuntime<unknown, PrimitiveRenderContext>(options);

    expect(
      Object.keys(wrap({ packs: [packOf(notePrimitive)] }).surfaces)
    ).toEqual(['react', 'text', 'markdown', 'slack']);
  });

  it('is what a full runtime satisfies', () => {
    expectTypeOf<IsomerRuntime>().toExtend<CoreIsomerRuntime>();
    expectTypeOf(drawingRuntime(notePrimitive)).toExtend<CoreIsomerRuntime>();
  });
});

describe('pack versions', () => {
  const packs = [
    definePrimitivePack({
      id: 'outer',
      version: 2,
      primitives: [wrapPrimitive, notePrimitive],
    }),
    definePrimitivePack({ id: 'inner', primitives: [boldPrimitive] }),
    definePrimitivePack({ id: 'unused', primitives: [plainPrimitive] }),
  ];
  const nested = {
    type: 'view' as const,
    body: [{ type: 'wrap', items: [{ type: 'bold', text: 'In' }] }],
  };

  it.each<[string, (options: { packs: typeof packs }) => CoreIsomerRuntime]>([
    ['createCoreIsomerRuntime', createCoreIsomerRuntime],
    ['createIsomerRuntime', createIsomerRuntime],
  ])(
    '%s stamps the packs a body uses, nested ones too, keeping what is recorded unless it is lower or not an integer',
    (_, create) => {
      const runtime = create({ packs });

      expect(runtime.stampPackVersions(nested)).toEqual({
        ...nested,
        packVersions: { outer: 2, inner: 1 },
      });
      expect(
        runtime.stampPackVersions({
          ...nested,
          packVersions: { outer: 1, inner: 4, gone: 1 },
        }).packVersions
      ).toEqual({ outer: 2, inner: 4, gone: 1 });
      expect(
        runtime.validate(
          runtime.stampPackVersions({
            ...nested,
            packVersions: { unused: 2, inner: Number.NaN },
          })
        ).errors
      ).toEqual([expect.objectContaining({ path: 'packVersions.unused' })]);
      expect(runtime.validate(runtime.stampPackVersions(nested)).valid).toBe(
        true
      );
    }
  );

  it('stamps nodes in fromNodeChildren fields, not objects in other data', () => {
    const { children: _walked, ...holder } = holderPrimitive;
    const unwalked = {
      ...holder,
      schema: z.object({
        type: z.literal('holder'),
        child: fromNodeChildren(z.looseObject({ type: z.string() })),
        data: z.unknown().optional(),
      }),
    };
    const runtime = createCoreIsomerRuntime({
      packs: [
        definePrimitivePack({ id: 'host', primitives: [unwalked] }),
        definePrimitivePack({ id: 'inner', primitives: [boldPrimitive] }),
        definePrimitivePack({ id: 'other', primitives: [plainPrimitive] }),
      ],
    });

    expect(
      runtime.stampPackVersions({
        type: 'view',
        body: [
          {
            type: 'holder',
            child: { type: 'bold', text: 'In' },
            data: { type: 'plain' },
          },
        ],
      }).packVersions
    ).toEqual({ host: 1, inner: 1 });
  });

  it('visits a node reached both as a child and a fromNodeChildren field once', () => {
    const visited = vi.fn(() => 'x');
    const nest = definePrimitive<{ type: 'nest'; inner?: PrimitiveNode }>({
      ...holderPrimitive,
      type: 'nest',
      catalog: {
        ...holderPrimitive.catalog,
        type: 'nest',
        example: { type: 'nest' },
      },
      examples: [{ type: 'nest' }],
      schemaFor: undefined,
      schema: z.object({
        type: z.literal('nest'),
        inner: fromNodeChildren(z.looseObject({ type: z.string() })).optional(),
      }),
      children: (node: { inner?: PrimitiveNode }) => {
        visited();
        return node.inner ? [{ node: node.inner, path: 'inner' }] : [];
      },
    } as never);
    const runtime = createCoreIsomerRuntime({
      packs: [definePrimitivePack({ id: 'nest', primitives: [nest] })],
    });
    let chain: PrimitiveNode = { type: 'nest' };
    for (let depth = 0; depth < 25; depth += 1) {
      chain = { type: 'nest', inner: chain } as PrimitiveNode;
    }
    visited.mockClear();

    runtime.stampPackVersions({ type: 'view', body: [chain] });
    expect(visited.mock.calls.length).toBeLessThanOrEqual(26);
  });

  it('stamps a pack named __proto__ as its own entry', () => {
    const runtime = createCoreIsomerRuntime({
      packs: [
        definePrimitivePack({ id: '__proto__', primitives: [notePrimitive] }),
      ],
    });
    const { packVersions } = runtime.stampPackVersions(view('Hi'));

    expect(Object.hasOwn(packVersions!, '__proto__')).toBe(true);
    expect(JSON.parse(JSON.stringify(packVersions))).toEqual(
      JSON.parse('{"__proto__":1}')
    );
  });

  it('refuses a composition stamped above an assembled pack on every validating surface', () => {
    const runtime = drawingRuntime(notePrimitive);
    const future = {
      ...view('Later'),
      packVersions: { 'test.drawing': 2 },
    };
    const refusal = (render: () => unknown) => {
      try {
        render();
      } catch (error) {
        return error;
      }
      return undefined;
    };
    const refused = {
      name: 'CompositionValidationError',
      errors: [{ path: 'packVersions.test.drawing' }],
    };

    expect(runtime.validate(future).valid).toBe(false);
    for (const render of [
      () => runtime.surfaces.text.render(future),
      () => runtime.surfaces.markdown.render(future),
      () => runtime.surfaces.slack.render(future),
      () => runtime.surfaces.snapshot.render(future),
      () =>
        runtime.surfaces.html.render(future, { onValidationError: 'throw' }),
    ]) {
      expect(refusal(render)).toMatchObject(refused);
    }
  });
});
