/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type CheckedComposition,
  type CheckedValidationResult,
  type Composition,
  MAX_REPORTED_ERRORS,
  type PrimitiveNode,
} from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  createViewRegistry,
  defineView,
  isRegisteredViewInputError,
  RegisteredViewInputError,
  type ViewInput,
} from './view_registry';

interface TestTextNode extends PrimitiveNode {
  type: 'text';
  body: string;
}

const validateComposition = (
  composition: Composition<TestTextNode>
): CheckedValidationResult<TestTextNode> => {
  const checked = structuredClone(
    composition
  ) as CheckedComposition<TestTextNode>;
  return composition.body.length > 0
    ? { valid: true, errors: [], warnings: [], composition: checked }
    : {
        valid: false,
        errors: [{ path: 'body', message: 'must contain at least one node' }],
        warnings: [],
        composition: checked,
      };
};

const textComposition = (body: string): Composition<TestTextNode> => ({
  type: 'view',
  body: [{ type: 'text', body }],
});

describe('view registry', () => {
  const registryView = defineView({
    id: 'test.summary',
    title: 'Summary',
    description: 'A registered summary view.',
    answers: ['Show summary'],
    build: () => textComposition('Summary body.'),
  });

  it('discovers and requests registered views', async () => {
    const registry = createViewRegistry(validateComposition);

    registry.register(registryView);

    expect(registry.list()).toEqual([
      expect.objectContaining({
        id: 'test.summary',
        title: 'Summary',
      }),
    ]);

    const response = await registry.request('test.summary', undefined);

    expect(response.validation).toEqual({
      valid: true,
      errors: [],
      warnings: [],
    });
    expect(response.composition.body).toEqual([
      { type: 'text', body: 'Summary body.' },
    ]);
  });

  it('rejects duplicate view ids', () => {
    const registry = createViewRegistry(validateComposition);

    registry.register(registryView);

    expect(() => registry.register(registryView)).toThrow(
      'View "test.summary" is already registered'
    );
  });

  it('rejects unknown view ids', async () => {
    const registry = createViewRegistry(validateComposition);

    await expect(registry.request('missing.view', undefined)).rejects.toThrow(
      'Unknown view "missing.view"'
    );
  });
});

describe('typed registered view inputs', () => {
  const inputSchema = z.object({
    service: z.string(),
    range: z.string().optional(),
    limit: z.number().min(1).max(100).optional(),
  });

  const typedView = defineView({
    id: 'test.typed',
    title: 'Typed view',
    description: 'A view with a Zod input schema.',
    answers: ['Show typed view'],
    input: inputSchema,
    build: ({ input }) => {
      const focus: string = input.service;
      const limit: number | undefined = input.limit;
      return textComposition(
        `Typed view for ${focus}${limit ? ` (limit ${limit})` : ''}`
      );
    },
  });

  it('infers the build input type from the Zod schema and validates valid input', async () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(typedView);

    const response = await registry.request('test.typed', undefined, {
      service: 'web',
      limit: 5,
    });

    expect(response.validation).toEqual({
      valid: true,
      errors: [],
      warnings: [],
    });
    expect(response.composition.body).toEqual([
      { type: 'text', body: 'Typed view for web (limit 5)' },
    ]);
  });

  it('throws RegisteredViewInputError with structured paths for invalid input', async () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(typedView);

    let caught: unknown;
    try {
      await registry.request('test.typed', undefined, {
        limit: 999,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({
      name: 'RegisteredViewInputError',
      code: 'VIEW_INPUT_INVALID',
      viewId: 'test.typed',
    });
    const error = caught as RegisteredViewInputError;
    expect(error.errors).toEqual(
      expect.arrayContaining([
        { path: 'service', message: 'is required' },
        expect.objectContaining({ path: 'limit' }),
      ])
    );
  });

  it('keeps every finding but caps the ones its message prints', () => {
    const errors = Array.from({ length: 9_000 }, (_, index) => ({
      path: `items[${index}]`,
      message: 'must be a number',
    }));
    const error = new RegisteredViewInputError('test.typed', errors);
    expect(error.errors).toHaveLength(9_000);
    expect(error.message.split('\n')).toHaveLength(MAX_REPORTED_ERRORS + 2);
    expect(error.message.split('\n').at(-1)).toBe(
      `  …and ${9_000 - MAX_REPORTED_ERRORS} more errors; repair these and validate again`
    );
  });

  it('reports a wrong input type as a type error, not a missing field', async () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(typedView);

    const caught = await registry
      .request('test.typed', undefined, { service: 'web', range: 42 })
      .catch((error: unknown) => error as RegisteredViewInputError);

    expect(caught).toMatchObject({ code: 'VIEW_INPUT_INVALID' });
    expect((caught as RegisteredViewInputError).errors).toHaveLength(1);
    expect((caught as RegisteredViewInputError).errors[0]?.path).toBe('range');
    expect((caught as RegisteredViewInputError).errors[0]?.message).not.toBe(
      'is required'
    );
  });

  it('derives inputSchema from the Zod input', () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(typedView);

    const summary = registry.get('test.typed');
    const schema = summary?.inputSchema as
      | {
          type?: string;
          properties?: Record<string, unknown>;
          required?: string[];
        }
      | undefined;

    expect(schema?.type).toBe('object');
    expect(schema?.properties?.service).toBeTypeOf('object');
    expect(schema?.properties?.range).toBeTypeOf('object');
    expect(schema?.properties?.limit).toBeTypeOf('object');
    expect(schema?.required).toContain('service');
    expect(schema?.required ?? []).not.toContain('range');
    expect(schema?.required ?? []).not.toContain('limit');
  });

  it('carries .describe() text and leaves defaulted fields optional in inputSchema', () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(
      defineView({
        id: 'test.described',
        title: 'Described view',
        answers: [],
        input: z
          .object({
            range: z
              .enum(['24h', '7d', '30d'])
              .default('7d')
              .describe('How far back to look.'),
            severity: z
              .array(z.enum(['critical', 'high']))
              .min(1)
              .optional()
              .describe('The severities to include.'),
            service: z.string().describe('The service to inspect.'),
          })
          .describe('What to look at.'),
        build: ({ input }) => textComposition(input.range),
      })
    );

    expect(registry.get('test.described')?.inputSchema).toMatchObject({
      description: 'What to look at.',
      properties: {
        range: { default: '7d', description: 'How far back to look.' },
        severity: { description: 'The severities to include.' },
        service: { description: 'The service to inspect.' },
      },
      required: ['service'],
    });
  });

  it('projects a summary once at register and hands out that instance', async () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(typedView);

    const summary = registry.get('test.typed');
    expect(summary?.inputSchema).toBeDefined();
    expect(registry.get('test.typed')).toBe(summary);
    expect(registry.list()).toEqual([summary]);
    expect(registry.list()[0]).toBe(summary);

    const response = await registry.request('test.typed', undefined, {
      service: 'checkout',
    });
    expect(response.view).toBe(summary);
  });

  it('keeps views without an input schema behaving as before', async () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(
      defineView({
        id: 'test.untyped',
        title: 'Untyped',
        description: 'Pre-schema view.',
        answers: ['x'],
        build: ({ input }) => textComposition(JSON.stringify(input)),
      })
    );

    const response = await registry.request('test.untyped', undefined, {
      whatever: ['really', 1, true],
    });
    expect(response.validation).toEqual({
      valid: true,
      errors: [],
      warnings: [],
    });
  });

  it('omits inputSchema for a view that declares no input', () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(
      defineView({
        id: 'test.no-input',
        title: 'No input',
        description: 'Takes whatever it is handed.',
        answers: ['x'],
        build: () => textComposition('none'),
      })
    );

    expect(registry.get('test.no-input')?.inputSchema).toBeUndefined();
  });
});

describe('defineView', () => {
  it('builds a view from build({ context, input })', async () => {
    const registry = createViewRegistry<{ user: string }, TestTextNode>(
      validateComposition
    );
    registry.register(
      defineView<{ user: string }, ViewInput, TestTextNode>({
        id: 'test.define.build',
        title: 'Define with build',
        answers: ['x'],
        build: ({ context, input }) =>
          textComposition(`${context.user}:${JSON.stringify(input)}`),
      })
    );

    const response = await registry.request(
      'test.define.build',
      { user: 'alice' },
      { q: 1 }
    );
    expect(response.composition.body).toEqual([
      { type: 'text', body: 'alice:{"q":1}' },
    ]);
  });

  it('defaults description to title and passes through answers/input schema', () => {
    const inputSchema = z.object({ service: z.string() });
    const view = defineView({
      id: 'test.define.metadata',
      title: 'Define metadata',
      answers: ['Show metadata'],
      input: inputSchema,
      build: ({ input: { service } }) => textComposition(service),
    });

    expect(view.description).toBe('Define metadata');
    expect(view.answers).toEqual(['Show metadata']);
    expect(view.input).toBe(inputSchema);
  });
});

describe('view examples', () => {
  const exampleView = (
    examples: { name: string; group?: string; input: ViewInput }[]
  ) =>
    defineView({
      id: 'test.examples',
      title: 'Examples',
      answers: [],
      input: z.object({ id: z.string().min(1) }),
      examples,
      build: ({ input: { id } }) => textComposition(id),
    });

  it('lists examples on the summary as plain copies, and they request cleanly', async () => {
    const registry = createViewRegistry(validateComposition);
    const input = { id: 'run-1' };
    registry.register(
      exampleView([
        { name: 'Running', group: 'Active', input },
        { name: 'Done', input: { id: 'run-2' } },
      ])
    );

    const { examples } = registry.get('test.examples')!;
    expect(examples).toEqual([
      { name: 'Running', group: 'Active', input: { id: 'run-1' } },
      { name: 'Done', input: { id: 'run-2' } },
    ]);
    expect(examples?.[0]?.input).not.toBe(input);
    const response = await registry.request(
      'test.examples',
      undefined,
      examples?.[0]?.input
    );
    expect(response.composition.body).toEqual([
      { type: 'text', body: 'run-1' },
    ]);
  });

  it('omits examples from a summary when the view declares none', () => {
    const registry = createViewRegistry(validateComposition);
    registry.register(exampleView([]));
    expect(registry.get('test.examples')).not.toHaveProperty('examples');
  });

  it('refuses an example its input schema rejects, at register', () => {
    const registry = createViewRegistry(validateComposition);
    const register = () =>
      registry.register(
        exampleView([
          { name: 'Good', input: { id: 'run-1' } },
          { name: 'Empty', input: { id: '' } },
        ])
      );
    expect(register).toThrow(
      expect.objectContaining({
        name: 'RegisteredViewInputError',
        code: 'VIEW_INPUT_INVALID',
        viewId: 'test.examples',
        errors: [expect.objectContaining({ path: 'examples[1].input.id' })],
      })
    );
    expect(registry.get('test.examples')).toBeUndefined();
  });

  it('refuses an example over the input budget, at register', () => {
    const registry = createViewRegistry(validateComposition, {
      inputBudget: { characters: 4 },
    });
    expect(() =>
      registry.register(
        exampleView([{ name: 'Long', input: { id: 'too long' } }])
      )
    ).toThrow(
      expect.objectContaining({
        code: 'VIEW_INPUT_INVALID',
        errors: [
          expect.objectContaining({
            code: 'INPUT_OVER_BUDGET',
            path: 'examples[0].input',
          }),
        ],
      })
    );
  });

  it('refuses an example JSON cannot express, at register', () => {
    const registry = createViewRegistry(validateComposition);
    expect(() =>
      registry.register(
        defineView({
          id: 'test.bigint',
          title: 'Bigint',
          answers: [],
          input: z.object({ id: z.bigint() }),
          examples: [{ name: 'Big', input: { id: 1n } }],
          build: () => textComposition('big'),
        })
      )
    ).toThrow(
      expect.objectContaining({
        code: 'VIEW_INPUT_INVALID',
        errors: [
          {
            path: 'examples[0].input',
            message: 'must be expressible as JSON',
          },
        ],
      })
    );
    expect(registry.get('test.bigint')).toBeUndefined();
  });

  it('refuses two examples with the same name', () => {
    const registry = createViewRegistry(validateComposition);
    expect(() =>
      registry.register(
        exampleView([
          { name: 'Same', input: { id: 'a' } },
          { name: 'Same', input: { id: 'b' } },
        ])
      )
    ).toThrow(
      expect.objectContaining({
        name: 'IsomerError',
        code: 'DUPLICATE_VIEW_EXAMPLE',
      })
    );
  });
});

describe('isRegisteredViewInputError', () => {
  // The other build's copy of the class: the same name and fields, another identity.
  class OtherRegisteredViewInputError extends Error {
    readonly code = 'VIEW_INPUT_INVALID';
    readonly viewId: unknown = 'test.view';
    readonly errors: unknown = [];

    constructor() {
      super('from the other build');
      this.name = 'RegisteredViewInputError';
    }
  }

  it('recognizes one, and one from another copy of the class', () => {
    const other = new OtherRegisteredViewInputError();
    expect(other).not.toBeInstanceOf(RegisteredViewInputError);
    expect(isRegisteredViewInputError(other)).toBe(true);
    expect(
      isRegisteredViewInputError(new RegisteredViewInputError('test.view', []))
    ).toBe(true);
  });

  it.each([new Error('plain'), null, undefined, 'RegisteredViewInputError'])(
    'rejects %s',
    (value) => {
      expect(isRegisteredViewInputError(value)).toBe(false);
    }
  );

  it('rejects the right name with an unknown code, no viewId, or no errors array', () => {
    const name = 'RegisteredViewInputError';
    const code = 'VIEW_INPUT_INVALID';
    expect(
      isRegisteredViewInputError({
        name,
        code: 'NOT_A_CODE',
        viewId: 'v',
        errors: [],
      })
    ).toBe(false);
    expect(
      isRegisteredViewInputError({ name, code, viewId: 1, errors: [] })
    ).toBe(false);
    expect(
      isRegisteredViewInputError({ name, code, viewId: 'v', errors: {} })
    ).toBe(false);
  });
});
