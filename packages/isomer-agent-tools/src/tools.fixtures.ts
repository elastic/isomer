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
import { createIsomerRuntime, defineView } from '@elastic/isomer-runtime';
import { type Composition } from '@elastic/isomer-sdk';
import { MAX_INPUT_DEPTH } from '@elastic/isomer-sdk/assembly';
import { z } from 'zod';

import { createIsomerTools } from './tools';
import type { IsomerTool, IsomerToolResult } from './types';

export const slide = slideDeckPrimitives.find(
  ({ type }) => type === 'slideFrame'
)!.examples[0];

export const oneSlide = { type: 'view', body: [slide] };

export const runtime = createIsomerRuntime({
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

export const call = (
  tools: readonly IsomerTool[],
  name: string,
  args: Record<string, unknown> = {}
): Promise<IsomerToolResult> => {
  const tool = tools.find((candidate) => candidate.name === name)!;
  return tool.handler(tool.inputSchema.parse(args));
};

export const textOf = ({ content }: IsomerToolResult): string => {
  const [block] = content;
  if (block?.type !== 'text') {
    throw new Error('expected a text block');
  }
  return block.text;
};

export const jsonOf = (result: IsomerToolResult): Record<string, unknown> =>
  JSON.parse(textOf(result)) as Record<string, unknown>;

export const nested = (depth: number): unknown =>
  Array.from({ length: depth - 1 }).reduce<unknown>((inner) => [inner], []);

export const FRAME_RULE = /exactly one "slideFrame" node, got 2 nodes/;

export const recordValidate = () => {
  const validated: unknown[] = [];
  const validate = (composition: Composition) => {
    const result = runtime.validate(composition);
    validated.push(result.composition);
    return result;
  };
  return { validate, validated };
};

export const TOO_DEEP = `input nests deeper than ${MAX_INPUT_DEPTH} levels`;

export const NOT_PLAIN_OBJECT =
  'input holds an object that is not a plain object or array, which is not plain data';

export const viewTools = (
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

export const triageRuntime = (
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

export const titled = ({ input }: { input: { range: string } }) =>
  ({ ...oneSlide, title: `Alerts, ${input.range}` }) as Composition;
