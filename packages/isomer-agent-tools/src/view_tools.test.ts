/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { slideDeckFrame, slidesPack } from '@elastic/isomer-primitives-slides';
import {
  createIsomerRuntime,
  defineView,
  type IsomerRuntime,
} from '@elastic/isomer-runtime';
import { type Composition, ISOMER_ERROR_CODES } from '@elastic/isomer-sdk';
import { MAX_INPUT_DEPTH } from '@elastic/isomer-sdk/assembly';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { ISOMER_TOOL_NAMES } from './names';
import { createIsomerTools } from './tools';
import {
  call,
  FRAME_RULE,
  jsonOf,
  nested,
  oneSlide,
  runtime,
  slide,
  textOf,
  titled,
  TOO_DEEP,
  triageRuntime,
} from './tools.fixtures';
import { createIsomerViewTools, isomerViewToolName } from './view_tools';

describe('createIsomerViewTools', () => {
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

// An invalid built composition is a normal answer from `isomer_request_view` and a failed call from a view's own tool.
describe.each([
  {
    tool: ISOMER_TOOL_NAMES.requestView,
    invalidIsError: undefined,
    call: (runtime: IsomerRuntime, input: Record<string, unknown>) =>
      call(
        createIsomerTools({ runtime, frame: slideDeckFrame }),
        ISOMER_TOOL_NAMES.requestView,
        { id: 'built', input }
      ),
  },
  {
    tool: 'a view’s own tool',
    invalidIsError: true,
    call: (runtime: IsomerRuntime, input: Record<string, unknown>) =>
      call(
        createIsomerViewTools({ runtime, frame: slideDeckFrame }),
        'built',
        input
      ),
  },
])('a failing view, through $tool', ({ call: request, invalidIsError }) => {
  const builtBy = (build: () => Composition) =>
    createIsomerRuntime({
      packs: [slidesPack],
      views: [
        defineView({
          id: 'built',
          title: 'Built',
          answers: [],
          input: z.object({ count: z.number().optional() }),
          build,
        }),
      ],
    });

  it('reports input the view refuses as its findings, before building', async () => {
    const build = vi.fn(() => oneSlide as Composition);
    const result = await request(builtBy(build), { count: 'many' });
    expect(build).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(jsonOf(result)).toEqual({
      error: 'Invalid input for view "built":',
      errors: [expect.stringContaining('count')],
    });
  });

  it('reports a view that throws as a failed call with its message', async () => {
    const result = await request(
      builtBy(() => {
        throw new Error('alerts index is down');
      }),
      {}
    );
    expect(result).toEqual({
      content: [{ type: 'text', text: 'alerts index is down' }],
      isError: true,
    });
  });

  it('reports an invalid built composition with its findings', async () => {
    const result = await request(
      builtBy(() => ({ type: 'view', body: [slide, slide] }) as Composition),
      {}
    );
    expect(result.isError).toBe(invalidIsError);
    expect(jsonOf(result)).toMatchObject({
      valid: false,
      errors: [expect.stringMatching(FRAME_RULE)],
    });
  });
});
