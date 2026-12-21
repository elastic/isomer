/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { slideDeckFrame, slidesPack } from '@elastic/isomer-primitives-slides';
import { createIsomerRuntime, defineView } from '@elastic/isomer-runtime';
import { createCoreIsomerRuntime } from '@elastic/isomer-runtime/core';
import {
  type Composition,
  CompositionValidationError,
  ISOMER_ERROR_CODES,
  MAX_INPUT_DEPTH,
} from '@elastic/isomer-sdk';
import { describe, expect, it, vi } from 'vitest';

import {
  appErrorHtml,
  ISOMER_APP_HTML_META_KEY,
  isomerAppToolMeta,
} from './app';
import { ISOMER_TOOL_NAMES } from './names';
import { createIsomerTools } from './tools';
import {
  call,
  FRAME_RULE,
  jsonOf,
  nested,
  NOT_PLAIN_OBJECT,
  oneSlide,
  runtime,
  slide,
  textOf,
  TOO_DEEP,
  viewTools,
} from './tools.fixtures';
import type { IsomerTool, IsomerToolResult } from './types';

describe('createIsomerTools', () => {
  const tools = createIsomerTools({ runtime, frame: slideDeckFrame });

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
