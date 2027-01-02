/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** @vitest-environment node */

import { createElement, Fragment, type ReactElement } from 'react';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'vm';
import { z } from 'zod';

import type {
  AnyPrimitiveDefinition,
  PrimitiveNode,
} from '../define/primitive_module';
import { definePrimitive } from '../define/primitive_module';

import { fromChildren, fromTextChildren } from './authored_fields';
import type { CompositionAuthorProps, JsxShim } from './jsx_shim';
import { buildJsxShim } from './jsx_shim';
import { parseCompositionJsx } from './parse_jsx';
import { printCompositionJsx } from './print_jsx';

/** What a real JSX compiler makes of `source`, evaluated against `shim`: the oracle the parser must match. */
const compileComposition = (source: string, shim: JsxShim) => {
  const { outputText } = ts.transpileModule(`result = ${source};`, {
    compilerOptions: {
      jsx: ts.JsxEmit.React,
      jsxFactory: 'h',
      jsxFragmentFactory: 'Fragment',
      target: ts.ScriptTarget.ES2022,
    },
  });
  const context: Record<string, unknown> = {
    ...shim,
    h: createElement,
    Fragment,
    result: undefined,
  };
  runInNewContext(outputText, context);
  return shim.toComposition(
    context.result as ReactElement<CompositionAuthorProps>
  );
};

const definition = (
  type: string,
  schema: z.ZodObject,
  extra: {
    children?: (node: { items: PrimitiveNode[] }) => {
      node: PrimitiveNode;
      path: string;
    }[];
  } = {}
) =>
  definePrimitive({
    type,
    catalog: { type, purpose: '', useWhen: [], avoidWhen: [], example: {} },
    examples: [],
    schema,
    renderers: { react: () => null, text: () => '', markdown: () => [] },
    ...extra,
  } as never) as AnyPrimitiveDefinition;

const calloutSchema = z.object({
  type: z.literal('callout'),
  title: z.string().optional(),
  body: fromTextChildren(z.string()),
  tone: z.enum(['primary', 'warning']).optional(),
});

const codeSchema = z.object({
  type: z.literal('code'),
  source: fromTextChildren(z.string(), {
    collapseWhitespace: false,
    dedent: true,
  }),
});

const statGroupSchema = z.object({
  type: z.literal('statGroup'),
  label: z.string().optional(),
  stats: fromChildren(
    'stat',
    z.array(
      z.object({
        label: z.string(),
        value: z.union([z.string(), z.object({ raw: z.number() })]),
        tags: z.array(z.string()).optional(),
      })
    ),
    { text: 'label' }
  ),
});

const stackSchema = z.object({
  type: z.literal('stack'),
  gap: z.number().optional(),
  items: z.array(z.object({ type: z.string() }).loose()),
});

const fixtures = [
  definition('callout', calloutSchema),
  definition('code', codeSchema),
  definition('statGroup', statGroupSchema),
  definition('stack', stackSchema, {
    children: (node: { items: PrimitiveNode[] }) =>
      node.items.map((item, index) => ({
        node: item,
        path: `items[${index}]`,
      })),
  }),
];
const shim = buildJsxShim(fixtures);
const schemaFor = (type: string) =>
  fixtures.find((fixture) => fixture.type === type)?.schema;

const parse = (source: string) => parseCompositionJsx(source, shim);

const refusal = (source: string): string => {
  try {
    parse(source);
  } catch (error) {
    expect(error).toMatchObject({
      name: 'IsomerError',
      code: 'INVALID_JSX_SOURCE',
    });
    return (error as Error).message;
  }
  throw new Error(`Parsed: ${source}`);
};

describe('parseCompositionJsx', () => {
  it.each([
    [
      'props of every literal kind',
      `<Composition title="Ops" meta={{ id: 'a', n: -1.5e2, ok: true, none: null, hex: 0x1f }}>
        <Stack gap={2}>
          <Callout tone="warning" title={'It\\'s "quoted"\\u00e9'}>Disk full.</Callout>
        </Stack>
      </Composition>`,
    ],
    [
      'JSX text, lines, entities, and expression children',
      `<Composition>
        <Callout>
          Error rate &amp; latency
             rose {"sharply"}{' '}  &lt;today&gt; &#x2014; &#169; &bogus;
          {/* a comment */}
        </Callout>
      </Composition>`,
    ],
    [
      'members, arrays, and a template literal',
      `<Composition>
        <StatGroup label="Summary">
          <StatGroup.Stat value={{ raw: 5 }} tags={["a", 'b',]}>Hosts</StatGroup.Stat>
          <StatGroup.Stat value="12">Errors</StatGroup.Stat>
        </StatGroup>
        <Code>{\`
          const a = 1;
            nested();
        \`}</Code>
      </Composition>`,
    ],
    [
      'elements in props, parentheses, comments, and a boolean attribute',
      `(
        // leading
        <Composition title='single' /* inline */>
          <Stack items={[<Callout body="one" />, (<Callout>two</Callout>)]} />
          <Stack items={[]}>{[<Callout body="ignored" key="k" />]}</Stack>
        </Composition>
      );`,
    ],
    [
      'quoted, numeric, and computed keys',
      `<Composition meta={{ "a b": 1, 'c': 2, 3: 3, ["__proto__"]: { x: 1 } }}>
        <Callout body="x" />
      </Composition>`,
    ],
    [
      'multi-line attribute strings',
      `<Composition title="one
        two"><Callout body="a&amp;b" /></Composition>`,
    ],
  ])('reads %s as a JSX compiler does', (_name, source) => {
    expect(JSON.stringify(parse(source))).toBe(
      JSON.stringify(compileComposition(source, shim))
    );
  });

  it('keeps __proto__ as data', () => {
    const { meta } = parse(
      '<Composition meta={{ ["__proto__"]: { polluted: true } }} />'
    );
    expect(Object.getPrototypeOf(meta)).toBe(Object.prototype);
    expect(Object.hasOwn(meta!, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('reads back what printCompositionJsx prints', () => {
    const composition = {
      type: 'view' as const,
      title: 'Round trip',
      meta: { source: 'agent' },
      body: [
        {
          type: 'stack',
          gap: 1,
          items: [
            {
              type: 'callout',
              tone: 'primary',
              body: 'Text with {braces} & <tags>',
            },
            {
              type: 'statGroup',
              stats: [
                { label: 'Hosts', value: { raw: 5 } },
                { label: '  spaced  ', value: '1', tags: ['x'] },
              ],
            },
            { type: 'code', source: 'if (a) {\n  b(`${c}`);\n}' },
          ],
        },
      ],
    };
    const { type: _type, body, ...root } = composition;
    const printed = printCompositionJsx(body, { schemaFor, shim }, { root });

    expect(parse(printed)).toEqual(composition);
  });

  it.each([
    ['an identifier', '<Composition title={name} />', '"name"', '1, column 21'],
    [
      'a call',
      '<Composition>{alert(1)}</Composition>',
      '"alert"',
      '1, column 15',
    ],
    [
      'a member expression',
      '<Composition meta={{ a: window.x }} />',
      '"window"',
      '1, column 25',
    ],
    [
      'an attribute spread',
      '<Composition {...props} />',
      'Spreads',
      '1, column 14',
    ],
    [
      'a child spread',
      '<Composition>{...items}</Composition>',
      'Spreads',
      '1, column 15',
    ],
    [
      'an object spread',
      '<Composition meta={{ ...x }} />',
      'Spreads',
      '1, column 22',
    ],
    [
      'a shorthand property',
      '<Composition meta={{ x }} />',
      'Expected ":"',
      '1, column 24',
    ],
    [
      'an import',
      "import x from 'y';\n<Composition />",
      'Imports',
      '1, column 1',
    ],
    [
      'a template substitution',
      '<Composition title={`a${b}`} />',
      'substitutions',
      '1, column 23',
    ],
    [
      'an unknown component',
      '<Composition>\n  <Chart />\n</Composition>',
      '<Chart>',
      '2, column 4',
    ],
    [
      'an intrinsic tag',
      '<Composition><div /></Composition>',
      '<div>',
      '1, column 15',
    ],
    [
      'a non-component member',
      '<Composition><Callout.displayName /></Composition>',
      '<Callout.displayName>',
      '1, column 15',
    ],
    ['the converter', '<toComposition />', '<toComposition>', '1, column 2'],
    [
      'a fragment',
      '<Composition><></></Composition>',
      'Fragments',
      '1, column 15',
    ],
    [
      'a mismatched close',
      '<Composition><Callout>x</Stack></Composition>',
      '</Callout>',
      '1, column 26',
    ],
    [
      'an unclosed element',
      '<Composition>\n<Callout>x',
      'never closed',
      '2, column 1',
    ],
    [
      'a brace in text',
      '<Composition><Callout>a } b</Callout></Composition>',
      '"}"',
      '1, column 25',
    ],
    [
      'trailing code',
      '<Composition />; run()',
      'after the root',
      '1, column 18',
    ],
    [
      'a __proto__ attribute',
      '<Composition __proto__="x" />',
      '__proto__',
      '1, column 14',
    ],
    [
      'a bare __proto__ key',
      '<Composition meta={{ __proto__: {} }} />',
      '["__proto__"]',
      '1, column 22',
    ],
    [
      'a duplicate attribute',
      '<Composition title="a" title="b" />',
      'Duplicate',
      '1, column 24',
    ],
  ])('refuses %s, naming the position', (_name, source, message, at) => {
    const error = refusal(source);
    expect(error).toContain(message);
    expect(error).toContain(`line ${at}`);
  });

  it('runs nothing in the source', () => {
    const globals = globalThis as Record<string, unknown>;
    globals.parseJsxRan = false;
    expect(() =>
      parse('<Composition title={(globalThis.parseJsxRan = true)} />')
    ).toThrow();
    expect(globals.parseJsxRan).toBe(false);
    delete globals.parseJsxRan;
  });

  it("leaves the shim's own refusals to toComposition", () => {
    expect(() => parse('<Callout body="x" />')).toThrow(
      expect.objectContaining({ code: 'AUTHOR_TYPE_MISMATCH' })
    );
  });
});
