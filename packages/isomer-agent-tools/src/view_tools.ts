/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ISOMER_ERROR_CODES, IsomerError } from '@elastic/isomer-sdk';
import {
  type AuthoringViewSummary,
  checkComposition,
} from '@elastic/isomer-sdk/author';
import { z, type ZodObject, type ZodType } from 'zod';

import { ISOMER_TOOL_NAMES } from './names';
import { errorResult } from './result';
import { formatNamesOf, invalidResult, renderer, tool } from './tools';
import type { IsomerTool, IsomerViewToolsOptions } from './types';

const FORMAT_FIELD = 'format';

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

// Lists the view's projected input for the agent but parses `format` alone; `viewRegistry.request` checks the rest.
const viewInputSchema = (
  view: AuthoringViewSummary,
  format: ZodType
): ZodObject => {
  const anyRecord = z.looseObject({ [FORMAT_FIELD]: format });
  const { inputSchema } = view;
  if (inputSchema?.type !== 'object') {
    return anyRecord;
  }
  const { $schema: _input, ...projected } = inputSchema;
  const properties = isRecord(projected.properties) ? projected.properties : {};
  if (Object.hasOwn(properties, FORMAT_FIELD)) {
    throw new IsomerError(
      ISOMER_ERROR_CODES.VIEW_INPUT_INVALID,
      `View "${view.id}" declares an input field "${FORMAT_FIELD}", which its tool reserves; rename the field.`
    );
  }
  const { $schema: _format, ...formatSchema } = z.toJSONSchema(format, {
    io: 'input',
  });
  return anyRecord.meta({
    ...projected,
    properties: { ...properties, [FORMAT_FIELD]: formatSchema },
    // A record's key rule constrains the view's keys, not the tool's own.
    ...(projected.propertyNames === undefined
      ? {}
      : {
          propertyNames: {
            anyOf: [projected.propertyNames, { const: FORMAT_FIELD }],
          },
        }),
  });
};

/**
 * One tool per view the registry lists at creation, whose input is the view's own plus an optional `format`; handlers never reject.
 * See `docs/agent-tools/index.md#one-tool-per-view`, including what it throws.
 */
export const createIsomerViewTools = <THostContext = unknown>(
  options: IsomerViewToolsOptions<THostContext>
): IsomerTool[] => {
  const { runtime, frame, formats = {}, hostContext, heading = true } = options;
  const formatNames = formatNamesOf(runtime, formats);
  const render = renderer(runtime, formats, heading);
  const formatInput = z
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
      inputSchema: viewInputSchema(view, formatInput),
      handler: async (parsed) => {
        const { [FORMAT_FIELD]: format = 'markdown', ...input } = parsed;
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
          return errorResult(error);
        }
      },
    });
  });
};
