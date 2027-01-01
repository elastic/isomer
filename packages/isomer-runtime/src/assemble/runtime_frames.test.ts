/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  type Composition,
  type DefaultPackTypes,
  definePrimitive,
  definePrimitiveFor,
  definePrimitivePack,
  type Frame,
  type PrimitiveNode,
} from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createIsomerRuntime } from './index';
import {
  type BoldNode,
  boldPrimitive,
  drawingRuntime,
  fixedFrame,
  frameOf,
  type NoteNode,
  notePrimitive,
  snapshotPackOf,
  testFrame,
  view,
} from './runtime.fixtures';

describe('createIsomerRuntime', () => {
  it("names the page a frame's own rule rejects", () => {
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: {
        single: {
          ...testFrame,
          validateBody: (body) =>
            body.length === 1 ? [] : ['needs exactly one node'],
        },
      },
    });
    const two = view('two');
    two.body.push({ type: 'note', text: 'more' });

    expect(() =>
      runtime.surfaces.snapshot?.renderPages([view('one'), two])
    ).toThrow(/frame "single" cannot draw page 2: needs exactly one node/);
  });

  it("hands a primitive the frame's resolved theme as env.theme", () => {
    interface SwatchNode extends PrimitiveNode {
      type: 'swatch';
    }
    const swatchPrimitive = definePrimitive<SwatchNode>({
      type: 'swatch',
      catalog: {
        type: 'swatch',
        purpose: 'Show the resolved theme.',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'swatch' },
      },
      examples: [{ type: 'swatch' }],
      schema: z.object({ type: z.literal('swatch') }),
      renderers: {
        react: (_node, { theme }) => createElement('span', null, String(theme)),
        text: () => '',
        markdown: () => [],
      },
    });
    const runtime = drawingRuntime(swatchPrimitive);

    const dark = runtime.surfaces.snapshot.renderNode(
      { type: 'swatch' },
      { theme: 'dark' }
    );
    expect(renderToStaticMarkup(dark.element)).toContain('dark-theme');

    const light = runtime.surfaces.snapshot.renderNode({
      type: 'swatch',
    });
    expect(renderToStaticMarkup(light.element)).toContain('light-theme');
  });

  it('draws one pack of nodes under whichever frame the render names', () => {
    // The inversion, stated as a test: vocabulary composes, frame is chosen.
    // The same body renders at either width, and neither pack has an opinion.
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive, boldPrimitive)],
      frames: {
        card: testFrame,
        wide: { ...testFrame, defaultWidth: 1920 },
      },
      defaultFrame: 'card',
    });
    const mixed: Composition = {
      type: 'view',
      body: [
        { type: 'note', text: 'narrow' } as NoteNode,
        { type: 'bold', text: 'wide' } as BoldNode,
      ],
    };

    expect(runtime.surfaces.snapshot?.render(mixed).width).toBe(600);
    expect(
      runtime.surfaces.snapshot?.render(mixed, { frame: 'wide' }).width
    ).toBe(1920);
  });

  it('rejects a frame name inherited from Object.prototype', () => {
    // `frame` is caller-supplied, so a truthiness check on the record would
    // treat `'constructor'` as a frame and fail later as a `TypeError` about
    // something unrelated.
    expect(() =>
      createIsomerRuntime({
        packs: [snapshotPackOf(notePrimitive)],
        frames: { card: testFrame },
        defaultFrame: 'constructor',
      })
    ).toThrow(/defaultFrame "constructor" is not one of the supplied frames/);

    const runtime = drawingRuntime(notePrimitive);
    expect(() =>
      runtime.surfaces.snapshot?.render(view('Framed'), { frame: 'toString' })
    ).toThrow(/no frame named "toString"/);
  });

  it('requires defaultFrame when more than one frame is supplied', () => {
    expect(() =>
      createIsomerRuntime({
        packs: [snapshotPackOf(notePrimitive)],
        frames: { card: testFrame, slide: fixedFrame },
      })
    ).toThrow(/defaultFrame is required/);
  });

  it('builds the snapshot surface for a frame named by the empty string', () => {
    // Degenerate but legal: `''` is a record key like any other, and a
    // truthiness check on the resolved default would drop the surface here
    // while every other part of the configuration reported itself as valid.
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { '': testFrame },
    });

    expect(runtime.surfaces.snapshot?.render(view('Framed')).width).toBe(600);
    expect(runtime.getCapabilities().surfaces).toContain('snapshot');
  });

  it('rejects an empty frames map rather than typing an absent snapshot surface as present', () => {
    expect(() =>
      createIsomerRuntime({
        packs: [snapshotPackOf(notePrimitive)],
        frames: {},
      })
    ).toThrow(
      expect.objectContaining({ name: 'IsomerError', code: 'EMPTY_FRAMES' })
    );
  });

  it('rejects defaultFrame when no frames are supplied', () => {
    expect(() =>
      createIsomerRuntime({
        packs: [snapshotPackOf(notePrimitive)],
        defaultFrame: 'card',
      })
    ).toThrow(
      expect.objectContaining({ name: 'IsomerError', code: 'UNKNOWN_FRAME' })
    );
  });

  it('rejects a render naming a frame it does not hold', () => {
    const runtime = drawingRuntime(notePrimitive);

    expect(() =>
      runtime.surfaces.snapshot?.render(view('Framed'), { frame: 'nope' })
    ).toThrow(/no frame named "nope"/);
  });

  it("refuses a body the frame's own rule rejects", () => {
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: {
        single: {
          ...testFrame,
          validateBody: (body) =>
            body.length === 1 ? [] : ['needs exactly one node'],
        },
      },
    });

    expect(() =>
      runtime.surfaces.snapshot?.render({
        type: 'view',
        body: [
          { type: 'note', text: 'one' } as NoteNode,
          { type: 'note', text: 'two' } as NoteNode,
        ],
      })
    ).toThrow(
      /frame "single" cannot draw this composition: needs exactly one node/
    );
  });

  it('reports the registered name when one frame is aliased under two keys', () => {
    const rejecting: Frame<string> = {
      ...testFrame,
      validateBody: () => ['rejected'],
    };
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: rejecting, slide: rejecting },
      defaultFrame: 'card',
    });
    const composition: Composition = {
      type: 'view',
      body: [{ type: 'note', text: 'one' } as NoteNode],
    };

    expect(() => runtime.surfaces.snapshot?.render(composition)).toThrow(
      /frame "card" cannot draw this composition: rejected/
    );
    expect(() =>
      runtime.surfaces.snapshot?.render(composition, { frame: 'slide' })
    ).toThrow(/frame "slide" cannot draw this composition: rejected/);
  });

  it('draws with a host palette in place of the frame default', () => {
    // Branding is a spread now rather than an override mechanism: frame is an
    // ordinary value the host owns, so there is nothing to reopen.
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: {
        card: {
          ...testFrame,
          theme: { light: 'brand-light', dark: 'brand-dark' },
        },
      },
    });

    const rendered = frameOf<{ theme: string }>(
      runtime.surfaces.snapshot.render(view('themed')).element
    );
    expect(rendered.props.theme).toBe('brand-light');
  });

  it('draws a host frame around the generically dispatched body', () => {
    // A frame replaces only the surround. The body inside it comes from the
    // runtime's dispatcher either way, so a host frame cannot change what a
    // spec contains.
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: {
        card: {
          ...testFrame,
          wrap: (spec, body, viewport) =>
            createElement(
              'host-frame',
              { title: spec.title, theme: viewport.theme },
              body
            ),
        },
      },
    });

    const rendered = frameOf<{ title?: string; theme: string }>(
      runtime.surfaces.snapshot.render(view('framed')).element
    );

    expect(rendered.type).toBe('host-frame');
    expect(rendered.props.theme).toBe('light-theme');
    expect(renderToStaticMarkup(rendered)).toContain('framed');
  });

  it('hands a frame the spec metadata without the body nodes', () => {
    // A frame that could read `body` could branch on a pack's node types, which
    // is the knowledge this split keeps out of the frame. Withholding it has to
    // happen at runtime — narrowing the parameter type alone would leave the
    // property reachable. `type` is absent for the same reason: the value is
    // built field by field rather than spread.
    let seen: object | undefined;
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: {
        card: {
          ...testFrame,
          wrap: (spec, body) => {
            seen = spec;
            return createElement('host-frame', null, body);
          },
        },
      },
    });

    runtime.surfaces.snapshot?.render({
      ...view('framed'),
      title: 'Quarterly',
    });

    expect(seen).toEqual({ title: 'Quarterly' });
    expect(Object.keys(seen!).sort()).toEqual(['subtitle', 'theme', 'title']);
  });

  it('keeps geometry with the frame a host reframes', () => {
    const runtime = createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: {
        card: {
          ...testFrame,
          wrap: (_spec, body) => createElement('host-frame', null, body),
        },
      },
    });

    // 600 from `testFrame.defaultWidth`, 40 from its per-node estimate: a
    // replaced frame is drawn within a viewport the frame still sizes.
    expect(runtime.surfaces.snapshot?.render(view('framed'))).toMatchObject({
      width: 600,
      height: 40,
    });
  });

  it('rejects a frame whose palette does not satisfy the packs', () => {
    const numberFrame: Frame<number> = {
      defaultWidth: 1,
      theme: { light: 1, dark: 2 },
      estimateHeight: () => 1,
      wrap: () => null,
    };
    // @ts-expect-error Frame<number> does not satisfy PrimitivePack<string>.
    createIsomerRuntime({
      packs: [snapshotPackOf(notePrimitive)],
      frames: { card: numberFrame },
    });
  });

  it('rejects a frame lacking the palette a pack derives from its primitives', () => {
    interface InkNode extends PrimitiveNode {
      type: 'ink';
    }
    const inkPrimitive = definePrimitiveFor<
      DefaultPackTypes & { theme: { ink: string } }
    >()<InkNode>({
      type: 'ink',
      catalog: {
        type: 'ink',
        purpose: 'Draw in the frame ink.',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'ink' },
      },
      examples: [{ type: 'ink' }],
      schema: z.object({ type: z.literal('ink') }),
      renderers: {
        react: (_node, { theme }) =>
          createElement('span', { style: { color: theme?.ink } }),
        text: () => '',
        markdown: () => [],
      },
    });
    const pack = definePrimitivePack({ id: 'ink', primitives: [inkPrimitive] });
    const frameOfTheme = <TTheme>(theme: TTheme): Frame<TTheme> => ({
      defaultWidth: 1,
      theme: { light: theme, dark: theme },
      estimateHeight: () => 1,
      wrap: () => null,
    });

    createIsomerRuntime({
      packs: [pack],
      frames: { card: frameOfTheme({ ink: 'black' }) },
    });
    // @ts-expect-error the pack's primitives read `ink`, which this frame does not supply.
    createIsomerRuntime({
      packs: [pack],
      frames: { card: frameOfTheme({ paper: 'white' }) },
    });
  });
});
