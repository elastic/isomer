/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { oneLine, type PrimitiveCatalogEntry } from '@elastic/isomer-sdk';
import {
  buildAuthoringPrompt,
  buildJsxShim,
  type JsxShim,
  parseCompositionJsx,
  printNodeJsx,
  readAuthoredSpec,
} from '@elastic/isomer-sdk/author';
import type { ZodType } from 'zod';

import {
  type ParsedAttempt,
  parseGenerated,
  stripCodeFence,
} from './score/validity';
import type { EvalFormat, EvalPromptInput, EvalRuntime } from './types';

const promptContext = ({ runtime, guide, rules }: EvalPromptInput) => {
  const context = runtime.getAuthoringContext();
  // Spread rather than pass `undefined`: `AuthoringPromptContext` declares these
  // optional, and `exactOptionalPropertyTypes` treats absent and undefined as
  // different. Absent is what drops the section.
  const { views } = context;
  return {
    guide,
    schema: context.schema,
    primitives: context.primitives,
    // No host examples: each catalog entry already shows its own shape.
    examples: [],
    ...(rules === undefined ? {} : { rules }),
    ...(views === undefined ? {} : { views }),
  };
};

/** The SDK's authoring prompt, answered with one JSON object. What `runEvals` uses unless told otherwise. */
export const jsonFormat: EvalFormat = {
  buildPrompt: (input) =>
    buildAuthoringPrompt(input.profile, promptContext(input)),
  parse: (raw) => parseGenerated(raw),
};

const capitalize = (value: string): string =>
  `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;

interface JsxEnv {
  shim: JsxShim;
  schemaFor: (type: string) => ZodType | undefined;
}

const jsxEnvs = new WeakMap<EvalRuntime, JsxEnv>();

const jsxEnv = (runtime: EvalRuntime): JsxEnv => {
  let env = jsxEnvs.get(runtime);
  if (!env) {
    const schemas = new Map(
      runtime.primitives.map(({ type, schema }) => [type, schema as ZodType])
    );
    env = {
      shim: buildJsxShim(runtime.primitives),
      schemaFor: (type) => schemas.get(type),
    };
    jsxEnvs.set(runtime, env);
  }
  return env;
};

const JSX_INTRO =
  'You compose views from scratch. Write a single JSX element that answers the question using only the primitives in the catalog below, and validate your output mentally against the JSON Schema before responding.';

const WRITING_JSX = `## Writing JSX

- \`<Composition>\` is the view. Its props are the view's own fields, such as \`title\`, and its children are its \`body\`.
- Each primitive is a component named by its \`type\` with the first letter capitalized: \`slideFrame\` is \`<SlideFrame>\`. A node's fields are the component's props under the same names; \`type\` is the tag, never a prop.
- Some fields are written as children instead, as each catalog entry's \`JSX\` line says: nested primitives as child elements, a list of records as member elements such as \`<SlideStats.Stat>\`, and a primitive's text as its text children. Any field can also be a prop holding the value the JSON Schema describes.
- The guide, the rules, and the JSON Schema describe a composition as JSON. Read each JSON object as the element it is written as here.
- Props hold data only: \`"strings"\`, and in braces numbers, \`true\`, \`false\`, \`null\`, arrays, object literals, and elements. No variables, function calls, spreads, imports, or \`\${}\` in template literals.
- JSX text cannot hold \`{\`, \`}\`, \`<\`, or \`>\`. Put text with them in a string child: \`{"p95 > 200 ms"}\`.
- Respond with the JSX alone, in one \`\`\`jsx fence: no import, export, or other code around it.`;

/** Which fields of `schema` a `<${owner}>` element fills from its children. */
const childFields = (
  schema: ZodType | undefined,
  member: string,
  path = ''
): string[] => {
  if (!schema) {
    return [];
  }
  const spec = readAuthoredSpec(schema);
  return [
    ...spec.text.map(({ field }) => `text → \`${path}${field}\``),
    ...spec.children.flatMap((child) => {
      const tag = `${member}.${capitalize(child.name)}`;
      const own = `\`<${tag}>\` → \`${path}${child.field}${child.array ? '[]' : ''}\`${
        child.textField ? ` (its text → \`${child.textField}\`)` : ''
      }`;
      return [
        own,
        ...(child.toItem
          ? []
          : childFields(
              child.itemSchema,
              member,
              `${path}${child.field}${child.array ? '[]' : ''}.`
            )),
      ];
    }),
    ...(spec.nodes ?? []).map(
      ({ field, array }) => `elements → \`${path}${field}${array ? '[]' : ''}\``
    ),
  ];
};

const jsxCatalogEntry = (entry: PrimitiveCatalogEntry, env: JsxEnv): string => {
  const tag = capitalize(entry.type);
  const lines = [`- \`${entry.type}\` — ${oneLine(entry.purpose)}`];
  if (entry.useWhen.length > 0) {
    lines.push(`  - Use when: ${oneLine(entry.useWhen.join(' '))}`);
  }
  if (entry.avoidWhen.length > 0) {
    lines.push(`  - Avoid when: ${oneLine(entry.avoidWhen.join(' '))}`);
  }
  const schema = env.schemaFor(entry.type);
  const spec = schema ? readAuthoredSpec(schema) : undefined;
  const branded = new Set(
    [
      ...(spec?.children ?? []),
      ...(spec?.text ?? []),
      ...(spec?.nodes ?? []),
    ].map(({ field }) => field)
  );
  // A child slot carries no brand; the example shows which field holds nodes.
  const isNode = (value: unknown) =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    env.schemaFor((value as { type: string }).type) !== undefined;
  const slots = Object.entries(entry.example as Record<string, unknown>)
    .filter(
      ([field, value]) =>
        !branded.has(field) &&
        (Array.isArray(value)
          ? value.length > 0 && value.every(isNode)
          : isNode(value))
    )
    .map(
      ([field, value]) =>
        `primitive elements → \`${field}${Array.isArray(value) ? '[]' : ''}\``
    );
  const children = [...childFields(schema, tag), ...slots];
  lines.push(
    `  - JSX: \`<${tag}>\`${children.length ? `; children: ${children.join(', ')}` : ''}`
  );
  const example = printNodeJsx(entry.example as never, env)
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');
  lines.push(`  - Example:\n\n    \`\`\`jsx\n${example}\n    \`\`\``);
  return lines.join('\n');
};

const CATALOG_HEADING = '## Primitive catalog\n\n';

/**
 * Experimental: the SDK's authoring prompt with the answer asked for as JSX.
 *
 * Built from the JSON prompt so only the syntax moves: the intro asks for an
 * element, a `## Writing JSX` section maps JSON onto JSX, and each catalog
 * entry shows its example as JSX and the fields its children fill. The guide,
 * rules, and JSON Schema are the JSON prompt's own. Answers are read by the
 * SDK's `parseCompositionJsx`, which builds data and runs nothing.
 *
 * Not an SDK authoring profile: it stays here until a run says whether to
 * keep it.
 */
export const jsxFormat: EvalFormat = {
  buildPrompt: (input) => {
    const env = jsxEnv(input.runtime);
    const context = promptContext(input);
    const prompt = buildAuthoringPrompt(input.profile, {
      ...context,
      intro: `${JSX_INTRO}\n\n${WRITING_JSX}`,
    });
    const start = prompt.indexOf(CATALOG_HEADING);
    const end = prompt.indexOf('\n\n## ', start + CATALOG_HEADING.length);
    if (start === -1) {
      throw new Error('The authoring prompt has no primitive catalog.');
    }
    const catalog = context.primitives
      .map((entry) => jsxCatalogEntry(entry, env))
      .join('\n');
    return `${prompt.slice(0, start + CATALOG_HEADING.length)}${catalog}${
      end === -1 ? '' : prompt.slice(end)
    }`;
  },
  parse: (raw, runtime): ParsedAttempt => {
    try {
      return {
        parsed: true,
        raw,
        value: parseCompositionJsx(
          stripCodeFence(raw, ['jsx', 'tsx']),
          jsxEnv(runtime).shim
        ),
      };
    } catch (error) {
      return {
        parsed: false,
        raw,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
};
