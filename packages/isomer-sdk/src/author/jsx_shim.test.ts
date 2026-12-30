/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createElement,
  Fragment,
  memo,
  type ReactElement,
  type ReactNode,
} from 'react';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import type { PrimitiveNode } from '../define/primitive_module';

import { fromTextChildren } from './authored_fields';
import { defineAuthorComponent } from './jsx';
import { buildJsxShim, textFromChildren } from './jsx_shim';
import { primitives } from './jsx_shim.fixtures';

const { Composition, Frame, Note, Split, Stack, toComposition } =
  buildJsxShim(primitives);

describe('buildJsxShim', () => {
  it('spreads leaf props and names PascalCase components from the primitive list', () => {
    const spec = toComposition(
      createElement(
        Composition,
        { title: 'Leaf' },
        createElement(Note, { body: 'Hello' })
      )
    );

    expect(spec).toEqual({
      type: 'view',
      title: 'Leaf',
      body: [{ type: 'note', body: 'Hello' }],
    });
  });

  it('ignores whitespace between sibling elements, as `<A /> <B />` on one line gives', () => {
    const spec = toComposition(
      createElement(
        Composition,
        null,
        createElement(Note, { body: 'a' }),
        ' ',
        createElement(Note, { body: 'b' })
      )
    );

    expect(spec.body).toEqual([
      { type: 'note', body: 'a' },
      { type: 'note', body: 'b' },
    ]);
    expect(() =>
      toComposition(
        createElement(
          Composition,
          null,
          createElement(Note, { body: 'a' }),
          String.fromCodePoint(0xa0)
        )
      )
    ).toThrow(expect.objectContaining({ code: 'EXPECTED_JSX_ELEMENT' }));
  });

  it('carries every root field onto the composition', () => {
    const spec = toComposition(
      createElement(
        Composition,
        {
          version: 1,
          title: 'Title',
          subtitle: 'Subtitle',
          theme: 'dark',
          meta: { source: 'test' },
        },
        createElement(Note, { body: 'Hello' })
      )
    );

    expect(spec).toEqual({
      type: 'view',
      version: 1,
      title: 'Title',
      subtitle: 'Subtitle',
      theme: 'dark',
      meta: { source: 'test' },
      body: [{ type: 'note', body: 'Hello' }],
    });
  });

  it('maps JSX children onto a unique child-array field from children()', () => {
    const spec = toComposition(
      createElement(
        Composition,
        null,
        createElement(
          Frame,
          { brand: 'Isomer' },
          createElement(Stack, null, createElement(Note, { body: 'Nested' }))
        )
      )
    );

    expect(spec.body).toEqual([
      {
        type: 'frame',
        brand: 'Isomer',
        body: [
          {
            type: 'stack',
            items: [{ type: 'note', body: 'Nested' }],
          },
        ],
      },
    ]);
  });

  it('lets an explicit array prop win over JSX children', () => {
    const spec = toComposition(
      createElement(
        Composition,
        null,
        createElement(
          Stack,
          { items: [{ type: 'note', body: 'Prop' }] },
          createElement(Note, { body: 'Child' })
        )
      )
    );

    expect(spec.body).toEqual([
      { type: 'stack', items: [{ type: 'note', body: 'Prop' }] },
    ]);
  });

  it('converts JSX element props for multi-slot containers', () => {
    const spec = toComposition(
      createElement(Composition, null, [
        createElement(Split, {
          left: createElement(Note, { body: 'L' }),
          right: createElement(Stack, null, createElement(Note, { body: 'R' })),
        }),
      ])
    );

    expect(spec.body).toEqual([
      {
        type: 'split',
        left: [{ type: 'note', body: 'L' }],
        right: [{ type: 'stack', items: [{ type: 'note', body: 'R' }] }],
      },
    ]);
  });

  it('converts an array of JSX elements on a child-array prop', () => {
    const spec = toComposition(
      createElement(
        Composition,
        null,
        createElement(Split, {
          left: [
            createElement(Note, { body: 'A' }),
            createElement(Note, { body: 'B' }),
          ],
          right: createElement(
            Fragment,
            null,
            createElement(Note, { body: 'C' })
          ),
        })
      )
    );

    expect(spec.body).toEqual([
      {
        type: 'split',
        left: [
          { type: 'note', body: 'A' },
          { type: 'note', body: 'B' },
        ],
        right: [{ type: 'note', body: 'C' }],
      },
    ]);
  });

  it.each([
    ['one element', (element: ReactElement) => element],
    ['an array', (element: ReactElement) => [element]],
    [
      'a fragment',
      (element: ReactElement) => createElement(Fragment, null, element),
    ],
  ])('rejects an unbranded element in a prop, given as %s', (_name, wrap) => {
    const Custom = memo(() => createElement(Note, { body: 'x' }));
    const elements = [createElement(Custom), createElement('div')];
    for (const element of elements) {
      for (const node of [
        createElement(Split, { left: wrap(element), right: [] }),
        createElement(Note, { body: wrap(element) }),
      ]) {
        expect(() =>
          toComposition(createElement(Composition, null, node))
        ).toThrow(
          expect.objectContaining({ code: 'EXPECTED_AUTHOR_COMPONENT' })
        );
      }
    }
  });

  it('rejects an unregistered type as a body node', () => {
    const Extra = defineAuthorComponent('extra');

    try {
      toComposition(createElement(Composition, null, createElement(Extra)));
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        name: 'IsomerError',
        code: 'INVALID_BODY_NODE',
      });
    }
  });

  it('rejects children on a type that has no field to fill from them', () => {
    try {
      toComposition(
        createElement(
          Composition,
          null,
          createElement(Note, { body: 'Leaf' }, createElement(Note))
        )
      );
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        name: 'IsomerError',
        code: 'UNEXPECTED_CHILDREN',
        message: '<Note> takes no JSX children; set its fields through props.',
      });
    }
    expect(
      toComposition(
        createElement(
          Composition,
          null,
          createElement(Note, { body: 'Leaf' }, null, false)
        )
      ).body
    ).toEqual([{ type: 'note', body: 'Leaf' }]);
  });

  it('rejects children on a container with several unbranded slots', () => {
    expect(() =>
      toComposition(
        createElement(
          Composition,
          null,
          createElement(Split, null, createElement(Note), createElement(Note))
        )
      )
    ).toThrow(
      expect.objectContaining({
        code: 'UNEXPECTED_CHILDREN',
        message: '<Split> takes no JSX children; set its fields through props.',
      })
    );
  });

  it('rejects children on a container whose nodes sit below a record', () => {
    const {
      Composition: Root,
      Note: Leaf,
      Wrap,
      toComposition: convert,
    } = buildJsxShim([
      { type: 'note' as const },
      {
        type: 'wrap' as const,
        children: (node: { items: { node: PrimitiveNode }[] }) =>
          node.items.map((item, index) => ({
            node: item.node,
            path: `items[${index}].node`,
          })),
      },
    ] as const);
    expect(() =>
      convert(
        createElement(
          Root,
          null,
          createElement(Wrap, null, createElement(Leaf))
        )
      )
    ).toThrow(
      expect.objectContaining({
        code: 'UNEXPECTED_CHILDREN',
        message: '<Wrap> takes no JSX children; set its fields through props.',
      })
    );
  });

  it('makes only a lone unbranded node field optional on props', () => {
    const node = z.object({ type: z.string() });
    const shim = buildJsxShim([
      {
        type: 'pair' as const,
        schema: z.object({
          type: z.literal('pair'),
          left: node,
          right: node.optional(),
        }),
      },
      {
        type: 'chart' as const,
        schema: z.object({
          type: z.literal('chart'),
          curve: z.object({ type: z.literal('linear') }),
        }),
      },
      {
        type: 'panel' as const,
        schema: z.object({ type: z.literal('panel'), body: z.array(node) }),
      },
    ]);
    expect(shim.Pair).toBeDefined();
    type PairProps = Parameters<typeof shim.Pair>[0];
    type ChartProps = Parameters<typeof shim.Chart>[0];
    type PanelProps = Parameters<typeof shim.Panel>[0];

    expectTypeOf<{ children: ReactNode }>().not.toExtend<PairProps>();
    expectTypeOf<{ children: ReactNode }>().not.toExtend<ChartProps>();
    expectTypeOf<{ children: ReactNode }>().toExtend<PanelProps>();
  });
});

describe('textFromChildren', () => {
  it('collapses whitespace by default', () => {
    expect(textFromChildren('  foo\n  bar  ')).toBe('foo bar');
  });

  it('keeps non-breaking and other Unicode spaces', () => {
    const nbsp = String.fromCodePoint(0xa0);
    const narrow = String.fromCodePoint(0x202f);
    expect(textFromChildren(` 10${nbsp}GB  1${narrow}234${nbsp}`)).toBe(
      `10${nbsp}GB 1${narrow}234${nbsp}`
    );
    expect(textFromChildren(`${nbsp}a\n`, { collapseWhitespace: false })).toBe(
      `${nbsp}a`
    );
  });

  it('preserves newlines when collapseWhitespace is false', () => {
    expect(
      textFromChildren('\n  const x = {\n  a: 1,\n};\n', {
        collapseWhitespace: false,
      })
    ).toBe('const x = {\n  a: 1,\n};');
  });

  it('reads source with `dedent`, keeping inner indentation and blank lines', () => {
    expect(
      textFromChildren('\n      a {\n        b;\n\n      }\n    ', {
        dedent: true,
      })
    ).toBe('a {\n  b;\n\n}');
  });

  it('fills a dedent-branded field from a template literal', () => {
    const {
      Composition: View,
      Snippet,
      toComposition: parse,
    } = buildJsxShim([
      {
        type: 'snippet' as const,
        schema: z.object({
          type: z.literal('snippet'),
          source: fromTextChildren(z.string(), { dedent: true }),
        }),
      },
    ] as const);
    expect(
      parse(
        createElement(
          View,
          null,
          createElement(Snippet, null, '\n  x\n    y\n')
        )
      ).body
    ).toEqual([{ type: 'snippet', source: 'x\n  y' }]);
  });

  it('rejects an element child', () => {
    for (const [element, code] of [
      [createElement(Note, { body: 'nope' }), 'EXPECTED_TEXT_CHILDREN'],
      [createElement('span', null, 'nope'), 'EXPECTED_AUTHOR_COMPONENT'],
    ] as const) {
      expect(() => textFromChildren(element)).toThrow(
        expect.objectContaining({ name: 'IsomerError', code })
      );
    }
  });
});
