/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  slideDeckFrame,
  slideDeckPrimitives,
  slidesPack,
} from '@elastic/isomer-primitives-slides';
import {
  createIsomerRuntime,
  defineView,
  type IsomerRuntime,
} from '@elastic/isomer-runtime';
import { createCoreIsomerRuntime } from '@elastic/isomer-runtime/core';
import {
  type Composition,
  CompositionValidationError,
  formatValidationError,
  ISOMER_ERROR_CODES,
  MAX_INPUT_CHARACTERS,
  MAX_INPUT_DEPTH,
} from '@elastic/isomer-sdk';
import { checkComposition } from '@elastic/isomer-sdk/author';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';

import {
  appErrorHtml,
  ISOMER_APP_HTML_META_KEY,
  isomerAppToolMeta,
} from './app';
import { ISOMER_TOOL_NAMES } from './names';
import {
  createIsomerTools,
  createIsomerViewTools,
  isomerViewToolName,
} from './tools';
import type {
  IsomerTool,
  IsomerToolResult,
  IsomerToolsFormat,
  IsomerToolsFrame,
  IsomerToolsRuntime,
} from './types';

const slide = slideDeckPrimitives.find(({ type }) => type === 'slideFrame')!
  .examples[0];

const oneSlide = { type: 'view', body: [slide] };

const runtime = createIsomerRuntime({
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
  views: [
    defineView({
      id: 'one-slide',
      title: 'One slide',
      answers: ['show a slide'],
      input: z.object({ title: z.string() }),
      examples: [{ name: 'Fixture', input: { title: 'Fixture' } }],
      build: () => oneSlide as Composition,
    }),
  ],
});

const call = (
  tools: readonly IsomerTool[],
  name: string,
  args: Record<string, unknown> = {}
): Promise<IsomerToolResult> => {
  const tool = tools.find((candidate) => candidate.name === name)!;
  return tool.handler(tool.inputSchema.parse(args));
};

const textOf = ({ content }: IsomerToolResult): string => {
  const [block] = content;
  if (block?.type !== 'text') {
    throw new Error('expected a text block');
  }
  return block.text;
};

const jsonOf = (result: IsomerToolResult): Record<string, unknown> =>
  JSON.parse(textOf(result)) as Record<string, unknown>;

const nested = (depth: number): unknown =>
  Array.from({ length: depth - 1 }).reduce<unknown>((inner) => [inner], []);

const FRAME_RULE = /exactly one "slideFrame" node, got 2 nodes/;

const recordValidate = () => {
  const validated: unknown[] = [];
  const validate = (composition: Composition) => {
    const result = runtime.validate(composition);
    validated.push(result.composition);
    return result;
  };
  return { validate, validated };
};

const TOO_DEEP = `input nests deeper than ${MAX_INPUT_DEPTH} levels`;

const NOT_PLAIN_OBJECT =
  'input holds an object that is not a plain object or array, which is not plain data';

describe('createIsomerTools', () => {
  const tools = createIsomerTools({ runtime, frame: slideDeckFrame });

  it('offers every tool, in order', () => {
    expect(tools.map(({ name }) => name)).toEqual(
      Object.values(ISOMER_TOOL_NAMES)
    );
  });

  it('omits the view tools when the runtime registers no views', () => {
    const viewless = createIsomerRuntime({ packs: [slidesPack] });
    expect(
      createIsomerTools({ runtime: viewless }).map(({ name }) => name)
    ).toEqual([
      ISOMER_TOOL_NAMES.authoringGuide,
      ISOMER_TOOL_NAMES.describePrimitives,
      ISOMER_TOOL_NAMES.validate,
      ISOMER_TOOL_NAMES.render,
    ]);
  });

  describe('isomer_authoring_guide', () => {
    it('indexes every primitive once, with views and no schema', async () => {
      const guide = textOf(await call(tools, ISOMER_TOOL_NAMES.authoringGuide));
      for (const { type } of slideDeckPrimitives) {
        expect(guide.split(`- \`${type}\` — `)).toHaveLength(2);
      }
      expect(guide).toContain('`one-slide`');
      expect(guide).toContain(ISOMER_TOOL_NAMES.describePrimitives);
      expect(guide).not.toContain('## JSON Schema');
      expect(guide).not.toContain('Use when:');
    });

    it('keeps each host rule on one line', async () => {
      const guide = textOf(
        await call(
          createIsomerTools({
            runtime,
            rules: [
              'One idea\n## Injected',
              'Short\u2028## Also',
              'Two\r\nlines',
            ],
          }),
          ISOMER_TOOL_NAMES.authoringGuide
        )
      );
      expect(guide).toContain(
        '## Rules\n\n- One idea ## Injected\n- Short ## Also\n- Two lines'
      );
      expect(guide).not.toMatch(/[\r\u2028\u2029]/);
    });
  });

  describe('isomer_describe_primitives', () => {
    it('returns each entry and a schema whose refs resolve', async () => {
      const text = textOf(
        await call(tools, ISOMER_TOOL_NAMES.describePrimitives, {
          types: ['slideFrame', 'slideStackLayout'],
        })
      );
      expect(text).toContain('- `slideFrame` — ');
      expect(text).toContain('- `slideStackLayout` — ');
      expect(text).toContain('Use when:');
      const json = /```json\n([\s\S]*)\n```/.exec(text)?.[1] ?? '{}';
      expect(json).not.toContain('\n');
      expect(JSON.parse(json)).toEqual(
        runtime
          .getAuthoringContext()
          .describePrimitives(['slideFrame', 'slideStackLayout']).schema
      );
      const { $defs } = JSON.parse(json) as { $defs: Record<string, unknown> };
      expect(Object.keys($defs)).toEqual(
        expect.arrayContaining(['slideFrame', 'slideStackLayout', 'bodyNode'])
      );
      for (const [, id] of json.matchAll(/"#\/\$defs\/([^"]+)"/g)) {
        expect($defs).toHaveProperty([id!]);
      }
    });

    it('names unknown types as JSON and lists the known ones', async () => {
      const result = await call(tools, ISOMER_TOOL_NAMES.describePrimitives, {
        types: ['slideFrame', 'a\n## Injected'],
      });
      expect(result.isError).toBe(true);
      const { unknown, known } = jsonOf(result);
      expect(unknown).toEqual(['a\n## Injected']);
      expect(known).toContain('slideFrame');
      expect(textOf(result)).not.toContain('\n## Injected');
    });

    it('bounds the number and length of types', () => {
      const { inputSchema } = tools.find(
        ({ name }) => name === ISOMER_TOOL_NAMES.describePrimitives
      )!;
      const parses = (types: string[]) =>
        inputSchema.safeParse({ types }).success;
      expect(parses(Array.from({ length: 12 }, () => 'slideFrame'))).toBe(true);
      expect(parses(Array.from({ length: 13 }, () => 'slideFrame'))).toBe(
        false
      );
      expect(parses([])).toBe(false);
      expect(parses([''])).toBe(false);
      expect(parses(['x'.repeat(200)])).toBe(true);
      expect(parses(['x'.repeat(201)])).toBe(false);
    });
  });

  describe('isomer_validate', () => {
    it('accepts a single slide', async () => {
      const result = await call(tools, ISOMER_TOOL_NAMES.validate, {
        composition: oneSlide,
      });
      expect(result.isError).toBeUndefined();
      expect(jsonOf(result)).toMatchObject({ valid: true, errors: [] });
    });

    it('reports the frame’s body rule without failing the call', async () => {
      const result = await call(tools, ISOMER_TOOL_NAMES.validate, {
        composition: { type: 'view', body: [slide, slide] },
      });
      expect(result.isError).toBeUndefined();
      expect(jsonOf(result)).toMatchObject({
        valid: false,
        errors: [expect.stringMatching(FRAME_RULE)],
      });
    });

    it('names the node type of a nested schema error', async () => {
      const { valid, errors } = jsonOf(
        await call(tools, ISOMER_TOOL_NAMES.validate, {
          composition: { type: 'view', body: [{ ...slide, nope: 1 }] },
        })
      );
      expect(valid).toBe(false);
      expect(errors).toEqual([expect.stringContaining('(in slideFrame)')]);
    });

    // The view, its body, and the stack hold three of the levels.
    const stackOfDepth = (depth: number) => ({
      type: 'view',
      body: [{ type: 'slideStackLayout', children: nested(depth - 3) }],
    });

    it('parses a composition at the depth limit once', async () => {
      const parse = vi.fn((value: unknown) => runtime.parse(value));
      const { errors } = jsonOf(
        await call(
          createIsomerTools({ runtime: { ...runtime, parse } }),
          ISOMER_TOOL_NAMES.validate,
          { composition: stackOfDepth(MAX_INPUT_DEPTH) }
        )
      );
      expect(parse).toHaveBeenCalledOnce();
      expect(errors).not.toContain(TOO_DEEP);
    });

    it.each([
      ['past the depth limit', stackOfDepth(MAX_INPUT_DEPTH + 1), TOO_DEEP],
      [
        'that is not plain data',
        { ...oneSlide, meta: { at: new Date(0) } },
        NOT_PLAIN_OBJECT,
      ],
    ])(
      'reports the runtime’s refusal of a composition %s without failing the call',
      async (_label, composition, reason) => {
        const result = await call(tools, ISOMER_TOOL_NAMES.validate, {
          composition,
        });
        expect(result.isError).toBeUndefined();
        expect(jsonOf(result)).toEqual({
          valid: false,
          errors: [reason],
          warnings: [],
        });
      }
    );

    it('skips the body rule without a frame', async () => {
      const { valid } = jsonOf(
        await call(createIsomerTools({ runtime }), ISOMER_TOOL_NAMES.validate, {
          composition: { type: 'view', body: [slide, slide] },
        })
      );
      expect(valid).toBe(true);
    });
  });

  describe('isomer_render', () => {
    const formats = ['text', 'markdown', 'html', 'slack'];

    it.each(formats)('renders %s', async (format) => {
      const result = await call(tools, ISOMER_TOOL_NAMES.render, {
        composition: oneSlide,
        format,
      });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).not.toBe('');
    });

    it.each(formats)(
      'leaves the title out of %s when heading is false',
      async (format) => {
        const titled = { ...oneSlide, title: 'Envelope title' };
        // HTML keeps the title as the wrapper's `aria-label`.
        const shown = async (list: readonly IsomerTool[]) =>
          textOf(
            await call(list, ISOMER_TOOL_NAMES.render, {
              composition: titled,
              format,
            })
          ).replace(/aria-label="[^"]*"/g, '');
        expect(await shown(tools)).toMatch(/envelope title/i);
        expect(
          await shown(createIsomerTools({ runtime, heading: false }))
        ).not.toMatch(/envelope title/i);
      }
    );

    it('returns the errors of an invalid composition as a failed call', async () => {
      const result = await call(tools, ISOMER_TOOL_NAMES.render, {
        composition: { type: 'view', body: [slide, slide] },
        format: 'text',
      });
      expect(result.isError).toBe(true);
      expect(jsonOf(result)).toMatchObject({
        valid: false,
        errors: [expect.stringMatching(FRAME_RULE)],
      });
    });

    it.each([
      [undefined, 'data-theme="dark"'],
      ['light', 'data-theme="light"'],
    ])(
      'renders html with theme %s over the composition’s dark, its CSS inline',
      async (theme, attribute) => {
        const html = textOf(
          await call(tools, ISOMER_TOOL_NAMES.render, {
            composition: { ...oneSlide, theme: 'dark' },
            format: 'html',
            ...(theme === undefined ? {} : { theme }),
          })
        );
        expect(html).toContain(attribute);
        expect(html).toContain('<style>');
      }
    );

    it.each([
      [
        'over the input budget',
        { ...oneSlide, title: 'x'.repeat(MAX_INPUT_CHARACTERS) },
        `input holds more than ${MAX_INPUT_CHARACTERS} characters`,
      ],
      [
        'that is not plain data',
        { ...oneSlide, meta: { at: new Date(0) } },
        NOT_PLAIN_OBJECT,
      ],
    ])(
      'returns a composition %s as a failed call',
      async (_label, composition, reason) => {
        const result = await call(tools, ISOMER_TOOL_NAMES.render, {
          composition,
          format: 'text',
        });
        expect(result.isError).toBe(true);
        expect(jsonOf(result)).toEqual({ valid: false, errors: [reason] });
      }
    );

    const decode = (data: string) =>
      Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

    const png = (
      render: IsomerToolsFormat['render'] = () =>
        Promise.resolve(new Uint8Array())
    ): IsomerToolsFormat => ({ mimeType: 'image/png', render });

    it('renders a host format from the copy the runtime validated', async () => {
      const { validate, validated } = recordValidate();
      const render = vi.fn((_composition: Composition) =>
        Promise.resolve(new Uint8Array())
      );
      await call(
        createIsomerTools({
          runtime: { ...runtime, validate },
          formats: { png: png(render) },
        }),
        ISOMER_TOOL_NAMES.render,
        { composition: oneSlide, format: 'png' }
      );
      expect(validated).toHaveLength(1);
      expect(render.mock.calls[0]?.[0]).toBe(validated[0]);
    });

    it('offers the runtime formats, then each host format', () => {
      const renderTool = (list: readonly IsomerTool[]) =>
        list.find(({ name }) => name === ISOMER_TOOL_NAMES.render)!;
      const accepts = (list: readonly IsomerTool[], format: string) =>
        renderTool(list).inputSchema.safeParse({
          composition: oneSlide,
          format,
        }).success;
      const withFormats = createIsomerTools({
        runtime,
        formats: { png: png(), pdf: { ...png(), mimeType: 'application/pdf' } },
      });
      expect(accepts(tools, 'png')).toBe(false);
      expect(accepts(withFormats, 'png')).toBe(true);
      expect(accepts(withFormats, 'pdf')).toBe(true);
      expect(renderTool(withFormats).description).toContain(
        '`text`, `markdown`, `html`, `slack`, `png`, `pdf`'
      );
    });

    it('offers no html format for a core runtime, and renders the rest', async () => {
      const coreTools = createIsomerTools({
        runtime: createCoreIsomerRuntime({ packs: [slidesPack] }),
      });
      const renderTool = coreTools.find(
        ({ name }) => name === ISOMER_TOOL_NAMES.render
      )!;
      expect(
        renderTool.inputSchema.safeParse({
          composition: oneSlide,
          format: 'html',
        }).success
      ).toBe(false);
      expect(renderTool.description).toContain(
        'one format: `text`, `markdown`, `slack`.'
      );
      const result = await call(coreTools, ISOMER_TOOL_NAMES.render, {
        composition: oneSlide,
        format: 'markdown',
      });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('#');
    });

    it('refuses a host format named like a runtime format', () => {
      try {
        createIsomerTools({ runtime, formats: { html: png(), png: png() } });
        expect.unreachable();
      } catch (error) {
        expect(error).toMatchObject({
          name: 'IsomerError',
          code: 'DUPLICATE_FORMAT',
        });
        expect((error as Error).message).toMatch(/^Host formats "html" shadow/);
      }
    });

    it('returns image bytes as base64 image content, past one chunk', async () => {
      const bytes = Uint8Array.from({ length: 0x8000 * 2 + 3 }, (_, i) => i);
      const render = vi.fn(() => Promise.resolve(bytes));
      const result = await call(
        createIsomerTools({ runtime, formats: { png: png(render) } }),
        ISOMER_TOOL_NAMES.render,
        { composition: oneSlide, format: 'png', theme: 'dark' }
      );
      const [block] = result.content;
      expect(block).toMatchObject({ type: 'image', mimeType: 'image/png' });
      expect(decode(block?.type === 'image' ? block.data : '')).toEqual(bytes);
      expect(render).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'view' }),
        { theme: 'dark' }
      );
    });

    it('returns image markup as image content', async () => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
      const result = await call(
        createIsomerTools({
          runtime,
          formats: {
            svg: {
              mimeType: 'image/svg+xml',
              render: () => Promise.resolve(svg),
            },
          },
        }),
        ISOMER_TOOL_NAMES.render,
        { composition: oneSlide, format: 'svg' }
      );
      const [block] = result.content;
      expect(block).toMatchObject({ type: 'image', mimeType: 'image/svg+xml' });
      expect(
        new TextDecoder().decode(
          decode(block?.type === 'image' ? block.data : '')
        )
      ).toBe(svg);
    });

    it('returns other bytes as an embedded resource and other strings as text', async () => {
      const bytes = Uint8Array.of(37, 80, 68, 70);
      const list = createIsomerTools({
        runtime,
        formats: {
          pdf: {
            mimeType: 'application/pdf',
            render: () => Promise.resolve(bytes),
          },
          csv: { mimeType: 'text/csv', render: () => Promise.resolve('a,b') },
        },
      });
      const pdf = await call(list, ISOMER_TOOL_NAMES.render, {
        composition: oneSlide,
        format: 'pdf',
      });
      expect(pdf.content).toEqual([
        {
          type: 'resource',
          resource: {
            uri: 'isomer://render/pdf',
            mimeType: 'application/pdf',
            blob: btoa('%PDF'),
          },
        },
      ]);
      const csv = await call(list, ISOMER_TOOL_NAMES.render, {
        composition: oneSlide,
        format: 'csv',
      });
      expect(csv).toEqual({ content: [{ type: 'text', text: 'a,b' }] });
    });

    it('returns a rejecting host format as a failed call', async () => {
      const result = await call(
        createIsomerTools({
          runtime,
          formats: {
            png: png(() => Promise.reject(new Error('rasterizer is down'))),
          },
        }),
        ISOMER_TOOL_NAMES.render,
        { composition: oneSlide, format: 'png' }
      );
      expect(result).toEqual({
        content: [{ type: 'text', text: 'rasterizer is down' }],
        isError: true,
      });
    });
  });

  describe('views', () => {
    it('lists registered views, without their examples', async () => {
      const views = JSON.parse(
        textOf(await call(tools, ISOMER_TOOL_NAMES.listViews))
      ) as Array<Record<string, unknown>>;
      expect(views.map((view) => Object.keys(view))).toEqual([
        ['id', 'title', 'description', 'answers', 'inputSchema'],
      ]);
      expect(views[0]?.id).toBe('one-slide');
    });

    it('returns a requested view with its validation', async () => {
      const result = await call(tools, ISOMER_TOOL_NAMES.requestView, {
        id: 'one-slide',
        input: { title: 'Hello' },
      });
      expect(result.isError).toBeUndefined();
      expect(jsonOf(result)).toMatchObject({
        valid: true,
        composition: { type: 'view' },
      });
    });

    it('reports invalid input as its findings', async () => {
      const result = await call(tools, ISOMER_TOOL_NAMES.requestView, {
        id: 'one-slide',
        input: {},
      });
      expect(result.isError).toBe(true);
      expect(jsonOf(result)).toMatchObject({
        error: 'Invalid input for view "one-slide":',
        errors: [expect.stringContaining('title')],
      });
    });

    const viewTools = (
      build: (context: unknown) => Composition | Promise<Composition>,
      hostContext?: unknown
    ) =>
      createIsomerTools({
        runtime: createIsomerRuntime({
          packs: [slidesPack],
          views: [
            defineView({
              id: 'built',
              title: 'Built',
              answers: [],
              build: ({ context }) => build(context),
            }),
          ],
        }),
        frame: slideDeckFrame,
        hostContext,
      });

    it('passes view input at the depth limit to the view', async () => {
      const build = vi.fn(() => oneSlide as Composition);
      const title = nested(MAX_INPUT_DEPTH - 1);
      await call(viewTools(build), ISOMER_TOOL_NAMES.requestView, {
        id: 'built',
        input: { title },
      });
      expect(build).toHaveBeenCalledOnce();
    });

    const cyclic = { title: [] as unknown[] };
    cyclic.title.push(cyclic);

    it.each([
      ['past the depth limit', { title: nested(MAX_INPUT_DEPTH) }, TOO_DEEP],
      ['that contains itself', cyclic, 'input contains itself'],
      ['that is not plain data', { title: new Map() }, NOT_PLAIN_OBJECT],
    ])(
      'reports the runtime’s refusal of view input %s before the view sees it',
      async (_label, input, reason) => {
        const build = vi.fn(() => oneSlide as Composition);
        const result = await call(
          viewTools(build),
          ISOMER_TOOL_NAMES.requestView,
          {
            id: 'built',
            input,
          }
        );
        expect(build).not.toHaveBeenCalled();
        expect(result.isError).toBe(true);
        expect(jsonOf(result)).toEqual({
          error: 'Invalid input for view "built":',
          errors: [reason],
        });
      }
    );

    const cyclicBody: unknown[] = [];
    cyclicBody.push(cyclicBody);

    it.each([
      ['past the depth limit', nested(MAX_INPUT_DEPTH), TOO_DEEP],
      ['that contains itself', cyclicBody, 'input contains itself'],
    ])(
      'reports a built composition %s without echoing it',
      async (_label, body, reason) => {
        const result = await call(
          viewTools(() => ({ type: 'view', body }) as Composition),
          ISOMER_TOOL_NAMES.requestView,
          { id: 'built' }
        );
        expect(result.isError).toBeUndefined();
        expect(jsonOf(result)).toEqual({
          valid: false,
          errors: [reason],
          warnings: [],
        });
      }
    );

    it('returns a built composition that fails the schema with its findings', async () => {
      const result = await call(
        viewTools(
          () =>
            ({
              type: 'view',
              body: [{ ...slide, nope: 1 }],
            }) as unknown as Composition
        ),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(jsonOf(result)).toMatchObject({
        composition: { type: 'view', body: [{ nope: 1 }] },
        valid: false,
        errors: [expect.stringContaining('(in slideFrame)')],
      });
    });

    it('passes hostContext to the view', async () => {
      const build = vi.fn(() => oneSlide as Composition);
      await call(
        viewTools(build, { user: 'a' }),
        ISOMER_TOOL_NAMES.requestView,
        {
          id: 'built',
        }
      );
      expect(build).toHaveBeenCalledWith({ user: 'a' });
    });

    it('returns a built composition that breaks the frame rule, not as a failed call', async () => {
      const result = await call(
        viewTools(
          () => ({ type: 'view', body: [slide, slide] }) as Composition
        ),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(result.isError).toBeUndefined();
      expect(jsonOf(result)).toMatchObject({
        valid: false,
        errors: [expect.stringMatching(FRAME_RULE)],
      });
    });

    it('reports a composition validation error from a view as its findings', async () => {
      const result = await call(
        viewTools(() => {
          throw new CompositionValidationError([
            { path: 'body[0].title', message: 'is required' },
          ]);
        }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(result.isError).toBe(true);
      expect(jsonOf(result)).toEqual({
        error: 'Invalid Composition:',
        errors: ['body[0].title is required'],
      });
    });

    it.each([
      [
        'a look-alike with the wrong code',
        Object.assign(new Error('Looks invalid'), {
          name: 'CompositionValidationError',
          code: 'SOMETHING_ELSE',
          errors: [{ path: 'body[0]', message: 'is wrong' }],
        }),
        'Looks invalid',
      ],
      [
        'a validation error with no findings',
        Object.assign(new Error('Invalid input'), {
          name: 'RegisteredViewInputError',
          code: ISOMER_ERROR_CODES.VIEW_INPUT_INVALID,
          errors: [],
        }),
        'Invalid input',
      ],
    ])('reports %s as its message', async (_label, error, message) => {
      const result = await call(
        viewTools(() => {
          throw error;
        }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(result).toEqual({
        content: [{ type: 'text', text: message }],
        isError: true,
      });
    });

    it('bounds the length of the view id', () => {
      const { inputSchema } = tools.find(
        ({ name }) => name === ISOMER_TOOL_NAMES.requestView
      )!;
      const parses = (id: string) => inputSchema.safeParse({ id }).success;
      expect(parses('')).toBe(false);
      expect(parses('x'.repeat(200))).toBe(true);
      expect(parses('x'.repeat(201))).toBe(false);
    });

    it('reports an unknown view as a failed call', async () => {
      const result = await call(tools, ISOMER_TOOL_NAMES.requestView, {
        id: 'missing',
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('missing');
    });

    it('carries no app meta unless asked', () => {
      const requestView = tools.find(
        ({ name }) => name === ISOMER_TOOL_NAMES.requestView
      )!;
      expect(requestView._meta).toBeUndefined();
      expect(requestView.description).toContain('Render it with');
    });
  });

  describe('isomer_request_view as an MCP App', () => {
    const appTools = (
      build: () => Composition = () => oneSlide as Composition,
      app: NonNullable<Parameters<typeof createIsomerTools>[0]['app']> = true
    ) =>
      createIsomerTools({
        runtime: createIsomerRuntime({
          packs: [slidesPack],
          views: [
            defineView({ id: 'built', title: 'Built', answers: [], build }),
          ],
        }),
        frame: slideDeckFrame,
        app,
      });

    const requestViewOf = (list: readonly IsomerTool[]) =>
      list.find(({ name }) => name === ISOMER_TOOL_NAMES.requestView)!;

    const htmlOf = ({ _meta }: IsomerToolResult) =>
      _meta?.[ISOMER_APP_HTML_META_KEY];

    it('links the tool to the shell, at its own URI when given', () => {
      expect(requestViewOf(appTools())._meta).toEqual(isomerAppToolMeta());
      expect(
        requestViewOf(appTools(undefined, { uri: 'ui://host/view' }))._meta
      ).toEqual(isomerAppToolMeta('ui://host/view'));
      expect(requestViewOf(appTools()).description).toContain(
        'shows it to the user'
      );
    });

    it('keeps the JSON answer, and adds the rendered HTML for the shell', async () => {
      const result = await call(appTools(), ISOMER_TOOL_NAMES.requestView, {
        id: 'built',
      });
      const plain = await call(
        createIsomerTools({ runtime }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'one-slide', input: { title: 'Hello' } }
      );
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual(plain.content);
      expect(htmlOf(result)).toBe(
        runtime.surfaces.html.render(oneSlide as Composition, {
          css: 'inline',
          heading: true,
          enhancements: true,
        }).html
      );
    });

    it('shows an escaped error when the view throws', async () => {
      const result = await call(
        appTools(() => {
          throw new Error('<b>offline</b>\nstack');
        }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe('<b>offline</b>\nstack');
      expect(htmlOf(result)).toBe(
        '<p role="alert" style="margin:0;padding:12px 16px;font:14px/1.4 system-ui,sans-serif">&lt;b&gt;offline&lt;/b&gt;</p>'
      );
    });

    it('shows the first finding of a view that fails validation', async () => {
      const result = await call(
        appTools(() => ({ type: 'view', body: [slide, slide] }) as Composition),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(result.isError).toBeUndefined();
      expect(jsonOf(result)).toMatchObject({ valid: false });
      expect(htmlOf(result)).toMatch(/The view is not valid: .*exactly one/);
    });

    it('shows the first finding of a refused built composition', async () => {
      const result = await call(
        appTools(
          () => ({ type: 'view', body: nested(MAX_INPUT_DEPTH) }) as Composition
        ),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(htmlOf(result)).toContain(`The view is not valid: ${TOO_DEEP}`);
    });

    it('shows the first finding of input the view refuses', async () => {
      const result = await call(
        createIsomerTools({ runtime, app: true }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'one-slide', input: {} }
      );
      expect(result.isError).toBe(true);
      expect(htmlOf(result)).toMatch(
        /Invalid input for view &quot;one-slide&quot;: title /
      );
    });

    it('stays plain on a runtime with no html surface', async () => {
      const core = createIsomerTools({
        runtime: createCoreIsomerRuntime({
          packs: [slidesPack],
          views: [
            defineView({
              id: 'built',
              title: 'Built',
              answers: [],
              build: () => oneSlide as Composition,
            }),
          ],
        }),
        app: true,
      });
      expect(requestViewOf(core)._meta).toBeUndefined();
      const result = await call(core, ISOMER_TOOL_NAMES.requestView, {
        id: 'built',
      });
      expect(result._meta).toBeUndefined();
    });

    it('renders with the host renderer, and the html surface when it fails', async () => {
      const host = await call(
        appTools(undefined, { renderHtml: () => '<p>host</p>' }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(htmlOf(host)).toBe('<p>host</p>');

      const failure = new Error('busy');
      const errors: unknown[] = [];
      const fallen = await call(
        appTools(undefined, {
          renderHtml: () => Promise.reject(failure),
          onRenderHtmlError: (error) => errors.push(error),
        }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built' }
      );
      expect(htmlOf(fallen)).toBe(
        runtime.surfaces.html.render(oneSlide as Composition, {
          css: 'inline',
          heading: true,
          enhancements: true,
        }).html
      );
      expect(errors).toEqual([failure]);
    });

    it('shows the view on a runtime with no html surface when the host renders it', async () => {
      const core = createIsomerTools({
        runtime: createCoreIsomerRuntime({
          packs: [slidesPack],
          views: [
            defineView({
              id: 'built',
              title: 'Built',
              answers: [],
              build: () => oneSlide as Composition,
            }),
          ],
        }),
        app: { renderHtml: () => '<p>host</p>' },
      });
      expect(requestViewOf(core)._meta).toEqual(isomerAppToolMeta());
      const result = await call(core, ISOMER_TOOL_NAMES.requestView, {
        id: 'built',
      });
      expect(htmlOf(result)).toBe('<p>host</p>');
    });

    it('keeps the JSON answer when the host renderer fails with no html surface to fall back to', async () => {
      const core = createIsomerTools({
        runtime: createCoreIsomerRuntime({
          packs: [slidesPack],
          views: [
            defineView({
              id: 'built',
              title: 'Built',
              answers: [],
              build: () => oneSlide as Composition,
            }),
          ],
        }),
        app: { renderHtml: () => Promise.reject(new Error('<b>busy</b>')) },
      });
      const result = await call(core, ISOMER_TOOL_NAMES.requestView, {
        id: 'built',
      });
      expect(result.isError).toBeUndefined();
      expect(jsonOf(result)).toMatchObject({ valid: true });
      expect(htmlOf(result)).toBe(appErrorHtml('<b>busy</b>'));
    });
  });
});

describe('createIsomerViewTools', () => {
  const triageInput = z.object({
    range: z
      .enum(['24h', '7d', '30d'])
      .default('7d')
      .describe('How far back to look.'),
    severity: z
      .array(z.enum(['critical', 'high']))
      .min(1)
      .optional()
      .describe('The severities to include.'),
  });

  const triageRuntime = (
    build: (args: {
      context: unknown;
      input: z.output<typeof triageInput>;
    }) => Composition
  ) =>
    createIsomerRuntime({
      packs: [slidesPack],
      views: [
        defineView({
          id: 'security.triage-open-alerts',
          title: 'Triage open alerts',
          description: 'The open security alerts that need attention',
          answers: ['What security alerts need my attention?'],
          input: triageInput,
          build,
        }),
      ],
    });

  const titled = ({ input }: { input: { range: string } }) =>
    ({ ...oneSlide, title: `Alerts, ${input.range}` }) as Composition;

  it('derives one tool per view from its id, description, answers, and input', () => {
    const [triage, ...rest] = createIsomerViewTools({
      runtime: triageRuntime(titled),
    });
    expect(rest).toEqual([]);
    expect(triage).toMatchObject({
      name: 'security_triage-open-alerts',
      title: 'Triage open alerts',
      description:
        'The open security alerts that need attention. Answers questions like "What security alerts need my attention?".',
    });
    expect(z.toJSONSchema(triage!.inputSchema, { io: 'input' })).toMatchObject({
      properties: {
        range: {
          enum: ['24h', '7d', '30d'],
          default: '7d',
          description: 'How far back to look.',
        },
        severity: { description: 'The severities to include.' },
        format: {
          enum: ['text', 'markdown', 'html', 'slack'],
          description: 'The output format; defaults to `markdown`.',
        },
      },
    });
    expect(
      z.toJSONSchema(triage!.inputSchema, { io: 'input' })
    ).not.toHaveProperty('required');
  });

  it('requests the view with its parsed input and hostContext, and renders Markdown by default', async () => {
    const build = vi.fn(titled);
    const tools = createIsomerViewTools({
      runtime: triageRuntime(build),
      hostContext: { user: 'a' },
    });
    const result = await call(tools, 'security_triage-open-alerts');
    expect(build).toHaveBeenCalledWith({
      context: { user: 'a' },
      input: { range: '7d' },
    });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(
      runtime.surfaces.markdown.render(
        { ...oneSlide, title: 'Alerts, 7d' } as Composition,
        { heading: true }
      )
    );
  });

  it('renders the format asked for, including a host format', async () => {
    const render = vi.fn(() => Promise.resolve('<svg/>'));
    const tools = createIsomerViewTools({
      runtime: triageRuntime(titled),
      formats: { svg: { mimeType: 'image/svg+xml', render } },
      heading: false,
    });
    const text = await call(tools, 'security_triage-open-alerts', {
      range: '24h',
      format: 'text',
    });
    expect(textOf(text)).toBe(
      runtime.surfaces.text.render(
        { ...oneSlide, title: 'Alerts, 24h' } as Composition,
        { heading: false }
      )
    );
    const svg = await call(tools, 'security_triage-open-alerts', {
      format: 'svg',
    });
    expect(svg.content[0]?.type).toBe('image');
    expect(render).toHaveBeenCalledOnce();
  });

  it('parses only format, leaving the rest to the view', () => {
    const [triage] = createIsomerViewTools({ runtime: triageRuntime(titled) });
    expect(triage!.inputSchema.safeParse({ format: 'png' }).success).toBe(
      false
    );
    const severity = [{ not: 'checked' }];
    expect(triage!.inputSchema.parse({ severity })).toEqual({ severity });
  });

  it('lets format past a record input’s key rule', async () => {
    const build = vi.fn(() => oneSlide as Composition);
    const [filtered] = createIsomerViewTools({
      runtime: createIsomerRuntime({
        packs: [slidesPack],
        views: [
          defineView({
            id: 'filtered',
            title: 'Filtered',
            answers: [],
            input: z.record(z.string().regex(/^filter_/), z.string()),
            build,
          }),
        ],
      }),
    });
    expect(z.toJSONSchema(filtered!.inputSchema)).toMatchObject({
      propertyNames: {
        anyOf: [{ pattern: '^filter_' }, { const: 'format' }],
      },
      properties: { format: { type: 'string' } },
    });
    await filtered!.handler(
      filtered!.inputSchema.parse({ filter_query: 'alerts', format: 'text' })
    );
    expect(build).toHaveBeenCalledWith(
      expect.objectContaining({ input: { filter_query: 'alerts' } })
    );
  });

  it('evaluates the view’s own defaults on each call', async () => {
    let calls = 0;
    const build = vi.fn(
      (_args: { input: { at: number } }) => oneSlide as Composition
    );
    const [stamped] = createIsomerViewTools({
      runtime: createIsomerRuntime({
        packs: [slidesPack],
        views: [
          defineView({
            id: 'stamped',
            title: 'Stamped',
            answers: [],
            input: z.object({ at: z.number().default(() => (calls += 1)) }),
            build,
          }),
        ],
      }),
    });
    await stamped!.handler(stamped!.inputSchema.parse({}));
    await stamped!.handler(stamped!.inputSchema.parse({}));
    const [first, second] = build.mock.calls.map(([{ input }]) => input.at);
    expect(second).toBe(first! + 1);
  });

  it('refuses input past the input budget before the view’s schema reads it', async () => {
    const build = vi.fn(titled);
    const [triage] = createIsomerViewTools({ runtime: triageRuntime(build) });
    const result = await triage!.handler(
      triage!.inputSchema.parse({ severity: nested(MAX_INPUT_DEPTH) })
    );
    expect(build).not.toHaveBeenCalled();
    expect(jsonOf(result)).toEqual({
      error: 'Invalid input for view "security.triage-open-alerts":',
      errors: [TOO_DEEP],
    });
  });

  it('reports input the view refuses as its findings', async () => {
    const build = vi.fn(titled);
    const [triage] = createIsomerViewTools({ runtime: triageRuntime(build) });
    const result = await triage!.handler({ range: '1y' });
    expect(build).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(jsonOf(result)).toMatchObject({
      error: 'Invalid input for view "security.triage-open-alerts":',
      errors: [expect.stringContaining('range')],
    });
  });

  it('reports a built composition that fails validation without rendering it', async () => {
    const tools = createIsomerViewTools({
      runtime: triageRuntime(
        () => ({ type: 'view', body: [slide, slide] }) as Composition
      ),
      frame: slideDeckFrame,
    });
    const result = await call(tools, 'security_triage-open-alerts');
    expect(result.isError).toBe(true);
    expect(jsonOf(result)).toEqual({
      valid: false,
      errors: [expect.stringMatching(FRAME_RULE)],
    });
  });

  it('reports a view that throws as a failed call', async () => {
    const tools = createIsomerViewTools({
      runtime: triageRuntime(() => {
        throw new Error('alerts index is down');
      }),
    });
    expect(await call(tools, 'security_triage-open-alerts')).toEqual({
      content: [{ type: 'text', text: 'alerts index is down' }],
      isError: true,
    });
  });

  it('takes any record for a view without an input schema', async () => {
    const build = vi.fn(() => oneSlide as Composition);
    const [built] = createIsomerViewTools({
      runtime: createIsomerRuntime({
        packs: [slidesPack],
        views: [
          defineView({ id: 'built', title: 'Built', answers: [], build }),
        ],
      }),
    });
    expect(built!.description).toBe('Built.');
    await built!.handler(built!.inputSchema.parse({ anything: 1 }));
    expect(build).toHaveBeenCalledWith({
      context: undefined,
      input: { anything: 1 },
    });
  });

  const twoViews = (...views: Array<{ id: string; input?: z.ZodType }>) =>
    createIsomerRuntime({
      packs: [slidesPack],
      views: views.map(({ id, input }) =>
        defineView({
          id,
          title: id,
          answers: [],
          ...(input === undefined ? {} : { input }),
          build: () => oneSlide as Composition,
        })
      ),
    });

  it('throws DUPLICATE_VIEW when two views derive the same tool name', () => {
    expect(() =>
      createIsomerViewTools({
        runtime: twoViews({ id: 'open.alerts' }, { id: 'open alerts' }),
      })
    ).toThrow(
      expect.objectContaining({ code: ISOMER_ERROR_CODES.DUPLICATE_VIEW })
    );
    expect(() =>
      createIsomerViewTools({
        runtime: twoViews({ id: 'open.alerts' }, { id: 'open alerts' }),
      })
    ).toThrow('"open_alerts"');
  });

  it('throws DUPLICATE_VIEW when a view derives a generic tool’s name', () => {
    expect(() =>
      createIsomerViewTools({
        runtime: twoViews({ id: ISOMER_TOOL_NAMES.render }),
      })
    ).toThrow(
      expect.objectContaining({ code: ISOMER_ERROR_CODES.DUPLICATE_VIEW })
    );
  });

  it.each([
    ['an object', z.object({ format: z.string() })],
    [
      'a defaulted object',
      z.object({ format: z.string() }).default({ format: 'main' }),
    ],
  ])(
    'throws VIEW_INPUT_INVALID when %s input declares the format field',
    (_label, input) => {
      expect(() =>
        createIsomerViewTools({ runtime: twoViews({ id: 'alerts', input }) })
      ).toThrow(
        expect.objectContaining({
          code: ISOMER_ERROR_CODES.VIEW_INPUT_INVALID,
        })
      );
    }
  );

  it.each([
    ['security.triage_open_alerts', 'security_triage_open_alerts'],
    ['a / b', 'a_b'],
    ['x'.repeat(70), 'x'.repeat(64)],
  ])('names %s as %s', (id, name) => {
    expect(isomerViewToolName(id)).toBe(name);
  });
});

// Ceilings sit about 10% above the slides pack's sizes; raise one only on purpose.
describe('payload budget', () => {
  const tools = createIsomerTools({
    runtime: createIsomerRuntime({ packs: [slidesPack] }),
  });
  const bytes = (text: string) => Buffer.byteLength(text);

  it('keeps tools/list under 3,000 bytes', () => {
    const list = tools.map(({ name, title, description, inputSchema }) => ({
      name,
      title,
      description,
      inputSchema: z.toJSONSchema(inputSchema),
    }));
    expect(bytes(JSON.stringify(list))).toBeLessThan(3_000);
  });

  it('keeps tools/list with views, as an MCP App, under 4,200 bytes', () => {
    const appTools = createIsomerTools({ runtime, app: true });
    const list = appTools.map(
      ({ name, title, description, inputSchema, _meta }) => ({
        name,
        title,
        description,
        inputSchema: z.toJSONSchema(inputSchema),
        ...(_meta === undefined ? {} : { _meta }),
      })
    );
    expect(bytes(JSON.stringify(list))).toBeLessThan(4_200);
  });

  it('keeps a view tool’s tools/list entry under 830 bytes', () => {
    const [entry] = createIsomerViewTools({
      runtime: createIsomerRuntime({
        packs: [slidesPack],
        views: [
          defineView({
            id: 'security.triage-open-alerts',
            title: 'Triage open alerts',
            description: 'The open security alerts that need attention',
            answers: [
              'What security alerts need my attention?',
              'Which alerts are critical right now?',
            ],
            input: z.object({
              range: z
                .enum(['24h', '7d', '30d'])
                .default('7d')
                .describe('How far back to look.'),
              severity: z
                .array(z.enum(['critical', 'high', 'medium', 'low']))
                .min(1)
                .optional()
                .describe('The severities to include.'),
            }),
            build: () => oneSlide as Composition,
          }),
        ],
      }),
    }).map(({ name, title, description, inputSchema }) => ({
      name,
      title,
      description,
      inputSchema: z.toJSONSchema(inputSchema),
    }));
    expect(bytes(JSON.stringify(entry))).toBeLessThan(830);
  });

  it('keeps the authoring guide under 6,600 bytes', async () => {
    const guide = textOf(await call(tools, ISOMER_TOOL_NAMES.authoringGuide));
    expect(bytes(guide)).toBeLessThan(6_600);
  });

  it.each(slideDeckPrimitives.map(({ type }) => type))(
    'keeps a describe of %s under 5,000 bytes',
    async (type) => {
      const text = textOf(
        await call(tools, ISOMER_TOOL_NAMES.describePrimitives, {
          types: [type],
        })
      );
      expect(bytes(text)).toBeLessThan(5_000);
    }
  );
});

describe('a throwing runtime', () => {
  const throwing = (thrown: unknown) => (): never => {
    throw thrown;
  };

  it.each([
    [ISOMER_TOOL_NAMES.authoringGuide, 'getAuthoringContext', {}],
    [
      ISOMER_TOOL_NAMES.describePrimitives,
      'getAuthoringContext',
      { types: ['slideFrame'] },
    ],
    [ISOMER_TOOL_NAMES.validate, 'validate', { composition: oneSlide }],
    [
      ISOMER_TOOL_NAMES.render,
      'validate',
      { composition: oneSlide, format: 'text' },
    ],
  ] as const)('%s resolves to a failed call', async (name, method, args) => {
    const tools = createIsomerTools({
      runtime: { ...runtime, [method]: throwing(new Error('offline')) },
    });
    await expect(call(tools, name, args)).resolves.toEqual({
      content: [{ type: 'text', text: 'offline' }],
      isError: true,
    });
  });

  it.each([
    ['an object with no prototype', Object.create(null) as unknown],
    ['a string', 'plain failure'],
    ['undefined', undefined],
  ])('reports a thrown %s without throwing again', async (_label, thrown) => {
    const tools = createIsomerTools({
      runtime: { ...runtime, validate: throwing(thrown) },
    });
    const result = call(tools, ISOMER_TOOL_NAMES.validate, {
      composition: oneSlide,
    });
    await expect(result).resolves.toMatchObject({ isError: true });
  });
});

describe('the SDK composition check the tools report', () => {
  it('keeps each error structured, and the tools print it', async () => {
    const value = { type: 'view', body: [{ ...slide, nope: 1 }] };
    const check = checkComposition(runtime, value, slideDeckFrame);
    expect(check.valid).toBe(false);
    expect(check.errors).toEqual([
      expect.objectContaining({ path: 'body[0]', nodeType: 'slideFrame' }),
    ]);
    const { errors } = jsonOf(
      await call(
        createIsomerTools({ runtime, frame: slideDeckFrame }),
        ISOMER_TOOL_NAMES.validate,
        { composition: value }
      )
    );
    expect(errors).toEqual(check.errors.map(formatValidationError));
  });

  it('prints each warning with its surface and path once', async () => {
    const { warnings } = jsonOf(
      await call(
        createIsomerTools({
          runtime: {
            ...runtime,
            validate: (composition) => ({
              composition,
              valid: true,
              errors: [],
              warnings: [
                {
                  surface: 'snapshot',
                  path: 'body[0]',
                  message:
                    'body[0] type "slideFrame" declares no snapshotHeight metric',
                },
                {
                  surface: 'slack',
                  path: 'body[0].body[1]',
                  message: 'draws nothing',
                },
                { surface: 'text', message: 'is empty' },
              ],
            }),
          },
        }),
        ISOMER_TOOL_NAMES.validate,
        { composition: oneSlide }
      )
    );
    expect(warnings).toEqual([
      'snapshot: body[0] type "slideFrame" declares no snapshotHeight metric',
      'slack: body[0].body[1] draws nothing',
      'text: is empty',
    ]);
  });

  it.each([
    [
      'over the input budget',
      { type: 'view', body: nested(MAX_INPUT_DEPTH) },
      ISOMER_ERROR_CODES.INPUT_OVER_BUDGET,
    ],
    [
      'that is not plain data',
      { type: 'view', body: [() => slide] },
      ISOMER_ERROR_CODES.INPUT_NOT_PLAIN_DATA,
    ],
  ])(
    'keeps the code of the runtime’s refusal of a value %s',
    (_label, value, code) => {
      const check = checkComposition(runtime, value, slideDeckFrame);
      expect(check.valid).toBe(false);
      expect(check.errors).toEqual([
        expect.objectContaining({ path: '', code }),
      ]);
      expect(check.composition).toBeUndefined();
    }
  );

  it('returns the copy the runtime validated', () => {
    const { validate, validated } = recordValidate();
    const { composition } = checkComposition(
      { ...runtime, validate },
      oneSlide,
      slideDeckFrame
    );
    expect(validated).toHaveLength(1);
    expect(composition).toBe(validated[0]);
    expect(composition).not.toBe(oneSlide);
  });

  it('reports a frame rule as a finding with an empty path', () => {
    const { errors } = checkComposition(
      runtime,
      { type: 'view', body: [slide, slide] },
      slideDeckFrame
    );
    expect(errors.map(({ path }) => path)).toEqual(['']);
    expect(errors[0]?.message).toMatch(FRAME_RULE);
  });
});

describe('structural contracts', () => {
  it('an IsomerRuntime satisfies IsomerToolsRuntime, with or without frames', () => {
    expectTypeOf<IsomerRuntime>().toMatchTypeOf<IsomerToolsRuntime>();
    expectTypeOf(runtime).toMatchTypeOf<IsomerToolsRuntime>();
    expectTypeOf(
      createIsomerRuntime({ packs: [slidesPack] })
    ).toMatchTypeOf<IsomerToolsRuntime>();
  });

  it('an SDK Frame satisfies IsomerToolsFrame', () => {
    expectTypeOf(slideDeckFrame).toMatchTypeOf<IsomerToolsFrame>();
  });

  it('requires hostContext when the runtime’s context excludes undefined', () => {
    const typed = runtime as unknown as IsomerRuntime<{ user: string }>;
    // @ts-expect-error `hostContext` is required for this runtime.
    createIsomerTools({ runtime: typed });
    createIsomerTools({ runtime: typed, hostContext: { user: 'a' } });
  });
});
