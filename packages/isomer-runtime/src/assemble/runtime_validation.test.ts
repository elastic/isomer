/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { type Composition } from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import type { SurfaceValidationErrorMode } from '../index';

import { createIsomerRuntime } from './index';
import {
  boldPrimitive,
  drawingRuntime,
  type NoteNode,
  notePrimitive,
  packOf,
  view,
  type WrapNode,
  wrapPrimitive,
} from './runtime.fixtures';

describe('createIsomerRuntime', () => {
  it('validates and renders custom-only primitive definitions', () => {
    const runtime = createIsomerRuntime({ packs: [packOf(notePrimitive)] });
    const spec = view('Runtime owned');

    expect(runtime.validate(spec)).toMatchObject({ valid: true, errors: [] });
    expect(runtime.surfaces.text.render(spec)).toBe('Runtime owned');
    expect(runtime.surfaces.markdown.render(spec)).toContain('Runtime owned');
    expect(runtime.surfaces.slack.render(spec).blocks).toEqual([
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: 'Runtime owned',
        },
      },
    ]);
  });

  it('exposes the same schema validate/parse use internally, memoized', () => {
    const runtime = createIsomerRuntime({ packs: [packOf(notePrimitive)] });
    const spec = view('Runtime owned');

    const schema = runtime.getCompositionSchema();
    expect(schema.safeParse(spec).success).toBe(true);
    expect(
      schema.safeParse({ type: 'view', body: [{ type: 'nope' }] }).success
    ).toBe(false);
    // Same instance every call: proves `getCompositionSchemaForDefinitions`'s
    // per-definitions-array memoization is actually being hit here, not just
    // present in the SDK.
    expect(runtime.getCompositionSchema()).toBe(schema);
  });

  it('parses an unknown value into a composition, reporting schema failures', () => {
    const runtime = createIsomerRuntime({ packs: [packOf(notePrimitive)] });

    const parsed = runtime.parse(
      JSON.parse('{"type":"view","body":[{"type":"note","text":"Wire"}]}')
    );
    expect(parsed).toMatchObject({ valid: true, errors: [] });
    expect(parsed.composition?.body).toEqual([{ type: 'note', text: 'Wire' }]);

    const rejected = runtime.parse({ type: 'view', body: [{ type: 'nope' }] });
    expect(rejected.valid).toBe(false);
    expect(rejected.composition).toBeUndefined();
    expect(rejected.errors.length).toBeGreaterThan(0);
  });

  it('derives validation from registered primitive schemas', () => {
    const runtime = createIsomerRuntime({ packs: [packOf(notePrimitive)] });

    expect(
      runtime.validate({
        type: 'view',
        body: [{ type: 'note' }],
      } as never)
    ).toMatchObject({ valid: false });
    expect(
      runtime.validate({
        type: 'view',
        body: [{ type: 'table', rows: [] }],
      } as never)
    ).toMatchObject({ valid: false });
  });

  it('reports a duplicate id nested under a container whose child path has no .node suffix', () => {
    // `wrap`'s own path fragment is `items[0]`, not the `.node`-suffixed shape
    // `row` and `dashboardGrid` happen to share — this is what would keep
    // passing if a collector went back to assuming that suffix rather than
    // joining whatever path the container actually reports.
    const runtime = createIsomerRuntime({
      packs: [packOf(notePrimitive, wrapPrimitive)],
    });

    const errors = runtime.validate({
      type: 'view',
      body: [
        { type: 'note', id: 'dup', text: 'first' } as NoteNode,
        {
          type: 'wrap',
          items: [{ type: 'note', id: 'dup', text: 'second' }],
        } as WrapNode,
      ],
    }).errors;

    expect(errors).toContainEqual({
      path: 'body[1].items[0].id',
      message: 'duplicates id "dup" first used at body[0]',
      nodeType: 'note',
    });
  });

  it('reports an ordinary bad node against its own type', () => {
    // The body keeps its discriminated union, so a malformed node is reported
    // against its own `type` rather than against every branch.
    const runtime = drawingRuntime(notePrimitive, boldPrimitive);

    const errors = runtime.validate({
      type: 'view',
      body: [{ type: 'note' }],
    }).errors;

    expect(errors).toEqual([
      { path: 'body[0].text', message: 'is required', nodeType: 'note' },
    ]);
  });

  it('throws on a semantically invalid composition by default everywhere but html and react', () => {
    const runtime = drawingRuntime(notePrimitive);
    const invalid: Composition = {
      type: 'view',
      body: [
        { type: 'note', id: 'dup', text: 'first' } as NoteNode,
        { type: 'note', id: 'dup', text: 'second' } as NoteNode,
      ],
    };

    expectInvalid(() => runtime.surfaces.text.render(invalid));
    expectInvalid(() => runtime.surfaces.markdown.render(invalid));
    expectInvalid(() => runtime.surfaces.slack.render(invalid));
    expectInvalid(() => runtime.surfaces.snapshot?.render(invalid));
    expect(runtime.surfaces.html.render(invalid).validationErrors).toEqual([
      {
        path: 'body[1].id',
        message: 'duplicates id "dup" first used at body[0]',
        nodeType: 'note',
      },
    ]);
    expect(
      runtime.surfaces.text.render(invalid, { onValidationError: 'ignore' })
    ).toBe('first\n\nsecond');
    expect(() =>
      // @ts-expect-error 'collect' is for html alone
      runtime.surfaces.text.render(invalid, { onValidationError: 'collect' })
    ).toThrow(
      expect.objectContaining({ code: 'INVALID_VALIDATION_ERROR_MODE' })
    );
  });

  it('rejects unknown validation modes on every string and snapshot entry point', () => {
    const { text, markdown, slack, snapshot, html } =
      drawingRuntime(notePrimitive).surfaces;
    const composition = view('Hi');
    const node = composition.body[0]!;
    const calls = [
      ['text', (options: never) => text.render(composition, options)],
      ['text', (options: never) => text.renderNode(node, options)],
      ['markdown', (options: never) => markdown.render(composition, options)],
      ['markdown', (options: never) => markdown.renderNode(node, options)],
      ['slack', (options: never) => slack.render(composition, options)],
      ['slack', (options: never) => slack.renderNode(node, options)],
      ['snapshot', (options: never) => snapshot.render(composition, options)],
      ['snapshot', (options: never) => snapshot.renderNode(node, options)],
      [
        'snapshot',
        (options: never) => snapshot.renderPages([composition], options),
      ],
      ['snapshot', (options: never) => snapshot.renderPages([], options)],
    ] as const;

    for (const [surface, render] of calls) {
      for (const mode of ['collect', 'other', null, false]) {
        expect(() => render({ onValidationError: mode } as never)).toThrow(
          expect.objectContaining({
            name: 'IsomerError',
            code: 'INVALID_VALIDATION_ERROR_MODE',
            message: `runtime: ${surface} onValidationError must be 'ignore' or 'throw'`,
          })
        );
      }
    }

    const modes: SurfaceValidationErrorMode[] = ['ignore', 'throw'];
    for (const mode of modes) {
      for (const [, render] of calls.slice(0, -1)) {
        expect(() =>
          render({ onValidationError: mode } as never)
        ).not.toThrow();
      }
    }
    expect(
      html.render(composition, { onValidationError: 'collect' })
        .validationErrors
    ).toEqual([]);
  });

  describe('rendering past findings', () => {
    const runtime = drawingRuntime(notePrimitive);
    const hostile =
      'dark;position:fixed;inset:0;background:url(https://evil.example/x)';
    const schemaInvalid: Record<string, unknown> = {
      'an unknown theme': { ...view('Hi'), theme: hostile },
      'an object title': { ...view('Hi'), title: { a: 1 } },
      'a string body': { type: 'view', body: 'abc' },
      'an unknown node type': { type: 'view', body: [{ type: 'nope' }] },
    };

    it.each(Object.entries(schemaInvalid))(
      'throws on %s on every surface',
      (_, value) => {
        const composition = value as Composition;
        const ignore = { onValidationError: 'ignore' } as const;

        expectInvalid(() => runtime.surfaces.html.render(composition));
        expectInvalid(() => runtime.surfaces.text.render(composition, ignore));
        expectInvalid(() =>
          runtime.surfaces.markdown.render(composition, ignore)
        );
        expectInvalid(() => runtime.surfaces.slack.render(composition, ignore));
        expectInvalid(() =>
          runtime.surfaces.snapshot?.render(composition, ignore)
        );
        expect(runtime.validate(composition)).toMatchObject({
          valid: false,
          composition: undefined,
        });
      }
    );

    it('sets no theme but light or dark where nothing validates it', () => {
      const { html } = runtime.surfaces.html.render(view('Hi'), {
        theme: hostile as 'dark',
      });
      const react = renderToStaticMarkup(
        runtime.surfaces.react.render(
          { ...view('Hi'), theme: hostile as 'dark' },
          { wrapper: true }
        )
      );

      for (const markup of [html, react]) {
        expect(markup).not.toContain('data-theme');
        expect(markup).not.toContain('evil.example');
      }
      expect(
        runtime.surfaces.html.render(view('Hi'), { theme: 'dark' }).html
      ).toContain('data-theme="dark" style="color-scheme:dark"');
    });
  });
});

const thrown = (render: () => unknown): unknown => {
  try {
    render();
  } catch (error) {
    return error;
  }
  return undefined;
};

const expectInvalid = (render: () => unknown): void => {
  const error = thrown(render) as { errors?: unknown[] };
  expect(error).toMatchObject({
    name: 'CompositionValidationError',
    code: 'COMPOSITION_INVALID',
  });
  expect(error.errors).not.toHaveLength(0);
};
