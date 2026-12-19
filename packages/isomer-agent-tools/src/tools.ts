/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type Composition,
  formatValidationError,
  isInputRefusal,
  ISOMER_ERROR_CODES,
  IsomerError,
  type RenderTheme,
  type ValidationError,
  type ValidationWarning,
} from '@elastic/isomer-sdk';
import {
  type AuthoringViewSummary,
  checkComposition,
} from '@elastic/isomer-sdk/author';
import { z, type ZodObject, type ZodType } from 'zod';

import {
  appErrorHtml,
  appErrorResult,
  ISOMER_APP_HTML_META_KEY,
  ISOMER_APP_URI,
  isomerAppToolMeta,
} from './app';
import { buildIsomerAuthoringGuide, buildPrimitiveDescriptions } from './guide';
import { ISOMER_TOOL_NAMES } from './names';
import { errorMessage, formatResult, jsonResult, textResult } from './result';
import type {
  IsomerTool,
  IsomerToolResult,
  IsomerToolsFormat,
  IsomerToolsOptions,
  IsomerToolsRuntime,
  IsomerToolsRuntimeFormat,
  IsomerViewToolsOptions,
} from './types';

// Printed for a model: its surface, then its path once, since a warning's
// message may already open with its path.
const formatWarning = ({ surface, path = '', message }: ValidationWarning) =>
  `${surface}: ${message.startsWith(path) ? message : formatValidationError({ path, message })}`;

const RUNTIME_FORMATS = [
  'text',
  'markdown',
  'html',
  'slack',
] as const satisfies readonly IsomerToolsRuntimeFormat[];

const isRuntimeFormat = (name: string): name is IsomerToolsRuntimeFormat =>
  (RUNTIME_FORMATS as readonly string[]).includes(name);

const MAX_DESCRIBED_TYPES = 12;

const MAX_INPUT_STRING_LENGTH = 200;

// The recursive node union is too large for a tool schema, so `isomer_validate` enforces shape.
const compositionInput = z
  .looseObject({})
  .describe(
    `A composition: \`{ "type": "view", "body": [...] }\`. Read \`${ISOMER_TOOL_NAMES.authoringGuide}\` for the primitives, and \`${ISOMER_TOOL_NAMES.describePrimitives}\` for the schema of each one you use, before writing one.`
  );

/** `definition` with a handler that resolves to a failed call rather than rejecting. */
const tool = <TInput extends ZodObject>(
  definition: IsomerTool<TInput>
): IsomerTool<TInput> => ({
  ...definition,
  handler: async (input) => {
    try {
      return await definition.handler(input);
    } catch (error) {
      return textResult(errorMessage(error), true);
    }
  },
});

const VALIDATION_ERROR_CODES: Readonly<Record<string, string>> = {
  CompositionValidationError: ISOMER_ERROR_CODES.COMPOSITION_INVALID,
  RegisteredViewInputError: ISOMER_ERROR_CODES.VIEW_INPUT_INVALID,
};

const isValidationError = (entry: unknown): entry is ValidationError => {
  const { path, message } = (entry ?? {}) as Partial<ValidationError>;
  return typeof path === 'string' && typeof message === 'string';
};

const hasValidationErrors = (
  error: unknown
): error is { message: string; errors: ValidationError[] } => {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { name, code, message, errors } = error as Record<string, unknown>;
  return (
    typeof name === 'string' &&
    Object.hasOwn(VALIDATION_ERROR_CODES, name) &&
    VALIDATION_ERROR_CODES[name] === code &&
    typeof message === 'string' &&
    Array.isArray(errors) &&
    errors.length > 0 &&
    errors.every(isValidationError)
  );
};

const viewErrorResult = (error: unknown): IsomerToolResult =>
  hasValidationErrors(error)
    ? jsonResult(
        {
          error: error.message.split('\n')[0],
          errors: error.errors.map(formatValidationError),
        },
        true
      )
    : textResult(errorMessage(error), true);

// The first line of what went wrong, for the person looking at the frame.
const viewErrorSummary = (error: unknown): string =>
  hasValidationErrors(error)
    ? `${error.message.split('\n')[0]} ${formatValidationError(error.errors[0]!)}`
    : errorMessage(error).split('\n')[0]!;

const withAppHtml = (
  result: IsomerToolResult,
  html: string
): IsomerToolResult => ({
  ...result,
  _meta: { ...result._meta, [ISOMER_APP_HTML_META_KEY]: html },
});

// The runtime's formats it has, then the host's, after checking no host format shadows one.
const formatNamesOf = (
  runtime: IsomerToolsRuntime,
  formats: Readonly<Record<string, IsomerToolsFormat>>
): [string, ...string[]] => {
  const hostFormats = Object.keys(formats);
  const shadowed = hostFormats.filter(isRuntimeFormat);
  if (shadowed.length > 0) {
    throw new IsomerError(
      ISOMER_ERROR_CODES.DUPLICATE_FORMAT,
      `Host formats ${shadowed.map((name) => `"${name}"`).join(', ')} shadow the runtime's own; rename them.`
    );
  }
  return [
    ...RUNTIME_FORMATS.filter((name) => runtime.surfaces[name] !== undefined),
    ...hostFormats,
  ] as [string, ...string[]];
};

const renderer =
  (
    runtime: IsomerToolsRuntime,
    formats: Readonly<Record<string, IsomerToolsFormat>>,
    heading: boolean
  ) =>
  async (
    composition: Composition,
    format: string,
    theme: RenderTheme | undefined
  ): Promise<IsomerToolResult> => {
    const themed = theme === undefined ? {} : { theme };
    if (!isRuntimeFormat(format)) {
      const hostFormat = formats[format];
      if (hostFormat === undefined) {
        return textResult(`The ${format} format is not available.`, true);
      }
      return formatResult(
        format,
        hostFormat,
        await hostFormat.render(composition, themed)
      );
    }
    switch (format) {
      case 'text':
        return textResult(
          runtime.surfaces.text.render(composition, { heading })
        );
      case 'markdown':
        return textResult(
          runtime.surfaces.markdown.render(composition, { heading })
        );
      case 'html':
        if (runtime.surfaces.html === undefined) {
          return textResult('The html format is not available.', true);
        }
        return textResult(
          runtime.surfaces.html.render(composition, {
            ...themed,
            css: 'inline',
            heading,
          }).html
        );
      case 'slack':
        return jsonResult(
          runtime.surfaces.slack.render(composition, { heading })
        );
    }
  };

const invalidResult = (errors: readonly ValidationError[]): IsomerToolResult =>
  jsonResult({ valid: false, errors: errors.map(formatValidationError) }, true);

/** The agent tools for `runtime`, whose handlers never reject. The view tools are included only when the registry lists a view at creation. Throws `DUPLICATE_FORMAT` when a host format takes a runtime format's name. */
export const createIsomerTools = <THostContext = unknown>(
  options: IsomerToolsOptions<THostContext>
): IsomerTool[] => {
  const {
    runtime,
    frame,
    formats = {},
    hostContext,
    heading = true,
    app = false,
  } = options;
  const formatNames = formatNamesOf(runtime, formats);
  const check = (value: unknown) => checkComposition(runtime, value, frame);
  const render = renderer(runtime, formats, heading);

  const authoringGuide = tool({
    name: ISOMER_TOOL_NAMES.authoringGuide,
    title: 'Isomer authoring guide',
    description: `Returns how to write a composition for this host: the guide, the rules, any registered views, and an index of the primitives by type and purpose. Read it first, then call \`${ISOMER_TOOL_NAMES.describePrimitives}\` for the primitives you pick.`,
    inputSchema: z.object({}),
    handler: () =>
      Promise.resolve(textResult(buildIsomerAuthoringGuide(options))),
  });

  const describePrimitives = tool({
    name: ISOMER_TOOL_NAMES.describePrimitives,
    title: 'Describe primitives',
    description: `Returns the full catalog entry and JSON Schema of each primitive type given: when to use it, when not to, an example, and every field. Ask for the types you will use, the containers you nest in included. Up to ${MAX_DESCRIBED_TYPES} per call, so call again for more.`,
    inputSchema: z.object({
      types: z
        .array(z.string().min(1).max(MAX_INPUT_STRING_LENGTH))
        .min(1)
        .max(MAX_DESCRIBED_TYPES)
        .describe('Primitive types from the guide’s index.'),
    }),
    handler: ({ types }) => {
      const known = runtime
        .getAuthoringContext()
        .primitives.map(({ type }) => type);
      const unknown = types.filter((type) => !known.includes(type));
      return Promise.resolve(
        unknown.length > 0
          ? jsonResult(
              { error: 'Unknown primitive types.', unknown, known },
              true
            )
          : textResult(buildPrimitiveDescriptions({ runtime, types }))
      );
    },
  });

  const validate = tool({
    name: ISOMER_TOOL_NAMES.validate,
    title: 'Validate a composition',
    description:
      'Checks a composition against the schema and the host’s rules. Returns `{ valid, errors, warnings }`; repair every error and validate again before rendering.',
    inputSchema: z.object({ composition: compositionInput }),
    handler: ({ composition }) => {
      const { valid, errors, warnings } = check(composition);
      return Promise.resolve(
        jsonResult({
          valid,
          errors: errors.map(formatValidationError),
          warnings: warnings.map(formatWarning),
        })
      );
    },
  });

  const renderTool = tool({
    name: ISOMER_TOOL_NAMES.render,
    title: 'Render a composition',
    description: `Validates a composition and renders it to one format: ${formatNames.map((name) => `\`${name}\``).join(', ')}. An invalid composition returns its errors instead.`,
    inputSchema: z.object({
      composition: compositionInput,
      format: z.enum(formatNames).describe('The output format.'),
      theme: z
        .enum(['auto', 'light', 'dark'])
        .optional()
        .describe('Color scheme; defaults to the composition’s own `theme`.'),
    }),
    handler: ({ composition, format, theme }) => {
      const checked = check(composition);
      if (!checked.valid) {
        return Promise.resolve(invalidResult(checked.errors));
      }
      return render(checked.composition, format, theme);
    },
  });

  const listViews = tool({
    name: ISOMER_TOOL_NAMES.listViews,
    title: 'List registered views',
    description:
      'Lists the host’s registered views: prebuilt compositions requested by id, with the questions each answers and its input schema. Prefer one over composing from scratch when it answers the question.',
    inputSchema: z.object({}),
    // A view's `examples` are fixtures for reviewers, not inputs an agent can count on, so they stay out.
    handler: () =>
      Promise.resolve(
        jsonResult(
          runtime.viewRegistry
            .list()
            .map(({ id, title, description, answers, inputSchema }) => ({
              id,
              title,
              description,
              answers,
              inputSchema,
            }))
        )
      ),
  });

  const appHtml = app === false ? undefined : runtime.surfaces.html;
  const appUri =
    app === true || app === false
      ? ISOMER_APP_URI
      : (app.uri ?? ISOMER_APP_URI);

  const requestView = tool({
    name: ISOMER_TOOL_NAMES.requestView,
    title: 'Request a registered view',
    description:
      appHtml === undefined
        ? `Builds a registered view by id with its input, and returns the composition with its validation result. Render it with \`${ISOMER_TOOL_NAMES.render}\`.`
        : `Builds a registered view by id with its input, shows it to the user, and returns the composition with its validation result. Render it with \`${ISOMER_TOOL_NAMES.render}\` only for another format.`,
    ...(appHtml === undefined ? {} : { _meta: isomerAppToolMeta(appUri) }),
    inputSchema: z.object({
      id: z
        .string()
        .min(1)
        .max(MAX_INPUT_STRING_LENGTH)
        .describe(`A view id from \`${ISOMER_TOOL_NAMES.listViews}\`.`),
      input: z
        .record(z.string(), z.unknown())
        .optional()
        .describe('Matches the view’s input schema.'),
    }),
    handler: async ({ id, input }) => {
      try {
        const { composition: built } = await runtime.viewRegistry.request(
          id,
          // `IsomerToolsOptions` requires it whenever `THostContext` excludes `undefined`.
          hostContext as THostContext,
          input
        );
        const { valid, errors, warnings, composition = built } = check(built);
        const refused = errors.some(isInputRefusal);
        const result = jsonResult({
          ...(refused ? {} : { composition }),
          valid,
          errors: errors.map(formatValidationError),
          warnings: warnings.map(formatWarning),
        });
        if (appHtml === undefined) {
          return result;
        }
        return withAppHtml(
          result,
          valid
            ? appHtml.render(composition, {
                css: 'inline',
                heading,
                enhancements: true,
              }).html
            : appErrorHtml(
                `The view is not valid: ${formatValidationError(errors[0]!)}`
              )
        );
      } catch (error) {
        const result = viewErrorResult(error);
        return appHtml === undefined
          ? result
          : {
              ...appErrorResult(viewErrorSummary(error)),
              content: result.content,
            };
      }
    },
  });

  const viewTools =
    runtime.viewRegistry.list().length > 0 ? [listViews, requestView] : [];

  return [
    authoringGuide,
    describePrimitives,
    validate,
    renderTool,
    ...viewTools,
  ];
};

const SURFACE_FIELD = 'surface';

const MAX_TOOL_NAME_LENGTH = 64;

/** The tool name {@link createIsomerViewTools} gives the view `id`: each run of characters outside `[A-Za-z0-9_-]` becomes `_`, cut to 64 characters, which every major model API accepts. */
export const isomerViewToolName = (id: string): string =>
  id.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, MAX_TOOL_NAME_LENGTH);

const sentence = (text: string): string => {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

const viewToolDescription = ({
  description,
  title,
  answers,
}: AuthoringViewSummary): string =>
  [
    sentence(description ?? title),
    ...(answers.length > 0
      ? [
          `Answers questions like ${answers.map((answer) => JSON.stringify(answer)).join(', ')}.`,
        ]
      : []),
  ].join(' ');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The tool lists the view's projected input as metadata, so an agent reads its
// descriptions, defaults, and required fields, while parsing checks `surface`
// alone. The rest reaches `viewRegistry.request` untouched, which applies the
// input budget, then the view's own schema and defaults.
const viewInputSchema = (
  view: AuthoringViewSummary,
  surface: ZodType
): ZodObject => {
  const anyRecord = z.looseObject({ [SURFACE_FIELD]: surface });
  const { inputSchema } = view;
  if (inputSchema?.type !== 'object') {
    return anyRecord;
  }
  const { $schema: _input, ...projected } = inputSchema;
  const properties = isRecord(projected.properties) ? projected.properties : {};
  if (Object.hasOwn(properties, SURFACE_FIELD)) {
    throw new IsomerError(
      ISOMER_ERROR_CODES.VIEW_INPUT_INVALID,
      `View "${view.id}" declares an input field "${SURFACE_FIELD}", which its tool reserves; rename the field.`
    );
  }
  const { $schema: _surface, ...surfaceSchema } = z.toJSONSchema(surface, {
    io: 'input',
  });
  return anyRecord.meta({
    ...projected,
    properties: { ...properties, [SURFACE_FIELD]: surfaceSchema },
    // A record's key rule constrains the view's keys, not the tool's own.
    ...(projected.propertyNames === undefined
      ? {}
      : {
          propertyNames: {
            anyOf: [projected.propertyNames, { const: SURFACE_FIELD }],
          },
        }),
  });
};

/**
 * One tool per view the registry lists at creation, named by {@link isomerViewToolName}, whose
 * input is the view's own plus an optional `surface`. Its handler requests the view, validates
 * it, and renders it, so an agent answers a question in one call. Handlers never reject.
 *
 * Throws `DUPLICATE_FORMAT` when a host format takes a runtime format's name, `DUPLICATE_VIEW`
 * when a view derives the same tool name as another view or as one of {@link ISOMER_TOOL_NAMES},
 * and `VIEW_INPUT_INVALID` when a view's input declares `surface`.
 */
export const createIsomerViewTools = <THostContext = unknown>(
  options: IsomerViewToolsOptions<THostContext>
): IsomerTool[] => {
  const { runtime, frame, formats = {}, hostContext, heading = true } = options;
  const formatNames = formatNamesOf(runtime, formats);
  const render = renderer(runtime, formats, heading);
  const surface = z
    .enum(formatNames)
    .optional()
    .describe('The output format; defaults to `markdown`.');

  const names = new Map<string, string>(
    Object.values(ISOMER_TOOL_NAMES).map((name) => [name, `the ${name} tool`])
  );
  return runtime.viewRegistry.list().map((view) => {
    const name = isomerViewToolName(view.id);
    const taken = names.get(name);
    if (taken !== undefined) {
      throw new IsomerError(
        ISOMER_ERROR_CODES.DUPLICATE_VIEW,
        `View "${view.id}" derives the tool name "${name}", which ${taken} takes; rename it.`
      );
    }
    names.set(name, `view "${view.id}"`);

    return tool({
      name,
      title: view.title,
      description: viewToolDescription(view),
      inputSchema: viewInputSchema(view, surface),
      handler: async (parsed) => {
        const { [SURFACE_FIELD]: format = 'markdown', ...input } = parsed;
        try {
          const { composition } = await runtime.viewRegistry.request(
            view.id,
            // `IsomerViewToolsOptions` requires it whenever `THostContext` excludes `undefined`.
            hostContext as THostContext,
            input
          );
          const checked = checkComposition(runtime, composition, frame);
          return checked.valid
            ? await render(checked.composition, format as string, undefined)
            : invalidResult(checked.errors);
        } catch (error) {
          return viewErrorResult(error);
        }
      },
    });
  });
};
