/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  Component,
  type ComponentType,
  createContext,
  createElement,
  forwardRef,
  Fragment,
  type FunctionComponent,
  lazy,
  memo,
  type ReactElement,
  type ReactNode,
  StrictMode,
  Suspense,
  useContext,
  useId,
  useMemo,
  useState,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { IsomerError } from '../composition/error';

import {
  fromChildren,
  fromNodeChildren,
  fromTextChildren,
} from './authored_fields';
import {
  buildJsxShim,
  type CompositionAuthorProps,
  textFromChildren,
} from './jsx_shim';
import { primitives } from './jsx_shim.fixtures';

const label = z.object({ label: z.string() });
const node = z.object({ type: z.string() });

const {
  Callout,
  Cards,
  Closing,
  Composition,
  Embed,
  Group,
  Note,
  Split,
  Stack,
  toComposition,
} = buildJsxShim([
  ...primitives,
  {
    type: 'callout' as const,
    schema: z.object({
      type: z.literal('callout'),
      body: fromTextChildren(z.string()),
    }),
  },
  {
    type: 'closing' as const,
    schema: z.object({
      type: z.literal('closing'),
      links: fromChildren(
        'link',
        z.array(
          z.object({
            label: z.string(),
            tags: fromChildren('tag', z.array(label)).optional(),
          })
        ),
        { text: 'label' }
      ),
    }),
  },
  {
    type: 'group' as const,
    schema: z.object({
      type: z.literal('group'),
      items: fromChildren('item', z.array(label), { text: 'label' }),
    }),
  },
  {
    type: 'embed' as const,
    schema: z.object({
      type: z.literal('embed'),
      slide: fromNodeChildren(node),
    }),
  },
  {
    type: 'cards' as const,
    schema: z.object({
      type: z.literal('cards'),
      cards: fromChildren('card', z.array(z.unknown()), {
        toItem(props: { title: ReactNode; children?: ReactNode }, context) {
          return {
            title: textFromChildren(props.title),
            items: context.parseChildren(props.children),
          };
        },
      }),
    }),
  },
]);

/** An element of a component typed to return anything, as untyped code can. */
const call = (
  render: () => unknown,
  name = 'Findings'
): ReactElement<CompositionAuthorProps> =>
  createElement(
    Object.assign(render, { displayName: name }) as FunctionComponent
  );

const note = (body: string) => createElement(Note, { body });
const noteNode = (body: string) => ({ type: 'note', body });
const notes = call(() => [note('a'), createElement(Fragment, null, note('b'))]);

const bodyOf = (...children: ReactNode[]) =>
  toComposition(createElement(Composition, null, ...children)).body;

const errorOf = (run: () => unknown): IsomerError => {
  try {
    run();
  } catch (error) {
    return error as IsomerError;
  }
  return expect.unreachable();
};

describe('function components in toComposition', () => {
  it('checks a function component’s props', () => {
    const Findings = ({ text }: { text: string }) => note(text);
    expect(bodyOf(createElement(Findings, { text: 'found' }))).toEqual([
      noteNode('found'),
    ]);

    const wrongProps = () =>
      toComposition(
        createElement(
          Composition,
          null,
          // @ts-expect-error text must be a string
          createElement(Findings, { text: 123 })
        )
      );
    expect(wrongProps).toEqual(expect.any(Function));
  });

  it('passes props and children, and flattens what each component returns in order', () => {
    const Findings = ({
      texts,
      children,
    }: {
      texts: string[];
      children?: ReactNode;
    }) =>
      createElement(
        Fragment,
        null,
        texts.map((text) => createElement(Note, { key: text, body: text })),
        children
      );
    const Outer = () =>
      createElement(Findings, { texts: ['a', 'b'] }, note('c'));

    expect(bodyOf(note('first'), createElement(Outer), note('last'))).toEqual(
      ['first', 'a', 'b', 'c', 'last'].map(noteNode)
    );
  });

  it('fills a child slot', () => {
    expect(bodyOf(createElement(Stack, null, notes))).toEqual([
      { type: 'stack', items: [noteNode('a'), noteNode('b')] },
    ]);
  });

  it('fills branded children, their nested brands and their text', () => {
    const links = call(() =>
      createElement(
        Closing.Link,
        null,
        call(() => 'Docs'),
        call(() => createElement(Closing.Tag, { label: 'new' }))
      )
    );
    const expected = [
      { type: 'closing', links: [{ label: 'Docs', tags: [{ label: 'new' }] }] },
    ];

    expect(bodyOf(createElement(Closing, null, links))).toEqual(expected);
    const Loose = Closing as ComponentType<{ links: unknown }>;
    expect(bodyOf(createElement(Loose, { links }))).toEqual(expected);
    expect(bodyOf(createElement(Loose, { links: [links] }))).toEqual(expected);
  });

  it('fills text children', () => {
    expect(
      bodyOf(
        createElement(
          Callout,
          null,
          'Found ',
          call(() => 3),
          call(() => ' issues')
        )
      )
    ).toEqual([{ type: 'callout', body: 'Found 3 issues' }]);
    expect(textFromChildren(call(() => ['a', 1]))).toBe('a1');
  });

  it('fills element props, alone and in an array', () => {
    expect(
      bodyOf(createElement(Split, { left: notes, right: [notes, note('c')] }))
    ).toEqual([
      {
        type: 'split',
        left: [noteNode('a'), noteNode('b')],
        right: [noteNode('a'), noteNode('b'), noteNode('c')],
      },
    ]);
  });

  it('fills a `fromNodeChildren` field', () => {
    expect(
      bodyOf(
        createElement(
          Embed,
          null,
          call(() => note('a'))
        )
      )
    ).toEqual([{ type: 'embed', slide: noteNode('a') }]);
  });

  it('is called by `parseChildren` and `textFromChildren` in a `toItem`', () => {
    expect(
      bodyOf(
        createElement(
          Cards,
          null,
          createElement(Cards.Card, { title: call(() => 'Title') }, notes)
        )
      )
    ).toEqual([
      {
        type: 'cards',
        cards: [{ title: 'Title', items: [noteNode('a'), noteNode('b')] }],
      },
    ]);
  });

  it('is not called under a prop that overrides the children', () => {
    const render = vi.fn(() => null);
    const child = createElement(render);

    expect(
      toComposition(createElement(Composition, { body: [] }, child)).body
    ).toEqual([]);
    expect(bodyOf(createElement(Stack, { items: [] }, child))).toEqual([
      { type: 'stack', items: [] },
    ]);
    expect(bodyOf(createElement(Callout, { body: 'x' }, child))).toEqual([
      { type: 'callout', body: 'x' },
    ]);
    expect(render).not.toHaveBeenCalled();
  });

  it('ignores item children when their text and nested fields are overridden', () => {
    const render = vi.fn(() => {
      throw new Error('unused');
    });
    const child = createElement(render);

    expect(
      bodyOf(
        createElement(
          Group,
          null,
          createElement(Group.Item, { label: 'x' }, child)
        )
      )
    ).toEqual([{ type: 'group', items: [{ label: 'x' }] }]);
    expect(
      bodyOf(
        createElement(
          Closing,
          null,
          createElement(Closing.Link, { label: 'x', tags: [] }, child)
        )
      )
    ).toEqual([{ type: 'closing', links: [{ label: 'x', tags: [] }] }]);
    expect(render).not.toHaveBeenCalled();
  });

  it('still reads item children when a nested field is unset', () => {
    const render = vi.fn(() => createElement(Closing.Tag, { label: 'new' }));
    expect(
      bodyOf(
        createElement(
          Closing,
          null,
          createElement(Closing.Link, { label: 'x' }, createElement(render))
        )
      )
    ).toEqual([
      { type: 'closing', links: [{ label: 'x', tags: [{ label: 'new' }] }] },
    ]);
    expect(render).toHaveBeenCalledOnce();
  });

  it('is called once per element', () => {
    const render = vi.fn(() => null);
    const child = createElement(render);

    bodyOf(
      child,
      createElement(Stack, null, child),
      createElement(Closing, null, child),
      createElement(Note, { body: 'x' }, child)
    );
    expect(render).toHaveBeenCalledTimes(4);
  });
});

describe('the root of toComposition', () => {
  const root = createElement(Composition, { title: 'T' }, note('a'));

  it('may be a component or a fragment that holds one Composition', () => {
    const expected = { type: 'view', title: 'T', body: [noteNode('a')] };

    expect(toComposition(call(() => root))).toEqual(expected);
    expect(
      toComposition(call(() => createElement(Fragment, null, null, root)))
    ).toEqual(expected);
    expect(toComposition(createElement(Fragment, null, root))).toEqual(
      expected
    );
  });

  it('rejects anything but one Composition', () => {
    for (const [element, code] of [
      [call(() => null), 'EXPECTED_JSX_ELEMENT'],
      [call(() => 'text'), 'EXPECTED_JSX_ELEMENT'],
      [call(() => [root, root]), 'UNEXPECTED_CHILDREN'],
      [call(() => note('a')), 'AUTHOR_TYPE_MISMATCH'],
    ] as const) {
      expect(errorOf(() => toComposition(element))).toMatchObject({
        name: 'IsomerError',
        code,
      });
    }
    expect(errorOf(() => bodyOf(call(() => root)))).toMatchObject({
      code: 'INVALID_BODY_NODE',
    });
  });
});

describe('what a function component returns', () => {
  it.each([[null], [undefined], [true], [false], [[]], [[null, false]]])(
    'adds nothing for %j',
    (value) => {
      expect(bodyOf(call(() => value))).toEqual([]);
    }
  );

  it.each([['text'], [3], [{ a: 1 }], [[{ a: 1 }]]])(
    'rejects %j where an element is expected',
    (value) => {
      expect(errorOf(() => bodyOf(call(() => value)))).toMatchObject({
        name: 'IsomerError',
        code: 'EXPECTED_JSX_ELEMENT',
      });
    }
  );

  it('rejects a promise, alone or among others, and handles its rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const reject = () => Promise.reject(new Error('late'));
    try {
      for (const value of [
        reject,
        () => [note('a'), reject(), reject()],
        () => createElement(Fragment, null, reject() as unknown as ReactNode),
        () => [
          reject(),
          createElement(Fragment, null, reject() as unknown as ReactNode),
        ],
        () => new Set([reject()]),
        function* () {
          yield reject();
          throw new Error('mid-way');
        },
        () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw reject();
        },
      ]) {
        expect(errorOf(() => bodyOf(call(value)))).toMatchObject({
          name: 'IsomerError',
          code: 'AUTHOR_COMPONENT_FAILED',
        });
      }
      expect(
        errorOf(() => bodyOf([reject()] as unknown as ReactNode))
      ).toMatchObject({ name: 'IsomerError', code: 'EXPECTED_JSX_ELEMENT' });
      expect(
        errorOf(() =>
          bodyOf(
            createElement(Fragment, null, reject() as unknown as ReactNode)
          )
        )
      ).toMatchObject({ name: 'IsomerError', code: 'EXPECTED_JSX_ELEMENT' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(
      errorOf(() => bodyOf(call(() => Promise.resolve(null)))).message
    ).toBe(
      '<Findings> returned a promise. toComposition is synchronous; await its data first and pass it as props.'
    );
    expect(
      errorOf(() =>
        bodyOf(
          call(() =>
            createElement(
              Fragment,
              null,
              Promise.resolve(null) as unknown as ReactNode
            )
          )
        )
      ).message
    ).toBe(
      '<Findings> returned a promise. toComposition is synchronous; await its data first and pass it as props.'
    );
  });
});

describe('a function component that throws', () => {
  it('is named, with the original error on `cause`', () => {
    const cause = new TypeError('No data.');
    const Named = () => {
      throw cause;
    };
    const suffix =
      'threw: No data. toComposition calls components as plain functions, so hooks and context are unavailable.';

    const error = errorOf(() => bodyOf(createElement(Named)));
    expect(error).toMatchObject({
      name: 'IsomerError',
      code: 'AUTHOR_COMPONENT_FAILED',
      message: `<Named> ${suffix}`,
    });
    expect(error.cause).toBe(cause);
    expect(errorOf(() => bodyOf(call(Named, 'Shown'))).message).toBe(
      `<Shown> ${suffix}`
    );
    expect(
      errorOf(() =>
        bodyOf(
          createElement(
            (() => () => {
              throw cause;
            })()
          )
        )
      ).message
    ).toBe(`<Anonymous> ${suffix}`);
  });

  it('passes an IsomerError through', () => {
    const own = new IsomerError('UNKNOWN_VIEW', 'Mine.');
    expect(
      errorOf(() =>
        bodyOf(
          call(() => {
            throw own;
          })
        )
      )
    ).toBe(own);
  });

  it('reports a generator that throws as it is read', () => {
    const cause = new Error('mid-way');
    const error = errorOf(() =>
      bodyOf(
        call(function* () {
          yield note('a');
          throw cause;
        })
      )
    );
    expect(error.code).toBe('AUTHOR_COMPONENT_FAILED');
    expect(error.cause).toBe(cause);
  });
});

describe('React features in toComposition', () => {
  const Context = createContext('x');

  describe('hooks', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each<[string, () => unknown]>([
      ['useState', () => useState(0)],
      ['useContext', () => useContext(Context)],
      ['useMemo', () => useMemo(() => 0, [])],
      ['useId', () => useId()],
    ])('rejects %s', (_name, hook) => {
      const UsesHook = () => {
        hook();
        return null;
      };
      const error = errorOf(() => bodyOf(createElement(UsesHook)));
      expect(error.code).toBe('AUTHOR_COMPONENT_FAILED');
      expect(error.message).toContain('hooks and context are unavailable');
    });
  });

  const Findings = () => note('a');
  class Classy extends Component {
    override render() {
      return note('a');
    }
  }
  const context =
    'React context is unavailable in toComposition; pass the value as props.';

  it.each<[string, ReactElement, string]>([
    [
      'memo',
      createElement(memo(Findings)),
      '<Findings> is wrapped in React.memo; pass the plain function component.',
    ],
    [
      'forwardRef',
      createElement(forwardRef(Findings)),
      '<Findings> is wrapped in React.forwardRef; pass the plain function component.',
    ],
    [
      'lazy',
      createElement(lazy(() => Promise.resolve({ default: Findings }))),
      '<Anonymous> is wrapped in React.lazy; pass the plain function component.',
    ],
    [
      'a class component',
      createElement(Classy),
      '<Classy> is a class component; pass a plain function component.',
    ],
    [
      'a context provider',
      createElement(Context.Provider, { value: 'y' }),
      context,
    ],
    [
      'a context consumer',
      createElement(Context.Consumer, { children: () => null }),
      context,
    ],
    [
      'Suspense',
      createElement(Suspense),
      '<Suspense> has no effect in a composition; remove it.',
    ],
    [
      'StrictMode',
      createElement(StrictMode),
      '<StrictMode> has no effect in a composition; remove it.',
    ],
    [
      'an HTML tag',
      createElement('div'),
      "<div> is an HTML tag; use the pack's components.",
    ],
  ])('rejects %s in every position', (_name, element, message) => {
    for (const body of [
      element,
      createElement(Closing, null, element),
      createElement(Callout, null, element),
      createElement(Split, { left: element, right: [] }),
      createElement(Split, { left: [element], right: [] }),
    ]) {
      expect(errorOf(() => bodyOf(body))).toMatchObject({
        name: 'IsomerError',
        code: 'EXPECTED_AUTHOR_COMPONENT',
        message,
      });
    }
  });
});

describe('the depth of function components', () => {
  it('stops a component that renders itself', () => {
    const Direct = (): ReactElement => createElement(Direct);
    const Branching = (): ReactElement =>
      createElement(
        Fragment,
        null,
        createElement(Branching),
        createElement(Branching)
      );
    const Nested = (): ReactElement =>
      createElement(Stack, null, createElement(Nested), createElement(Nested));
    const InProp = (): ReactElement =>
      createElement(Split, { left: createElement(InProp), right: [] });
    const InItem = (): ReactElement =>
      createElement(
        Cards,
        null,
        createElement(Cards.Card, { title: 'x' }, createElement(InItem))
      );

    for (const component of [Direct, Branching, Nested, InProp, InItem]) {
      expect(errorOf(() => bodyOf(createElement(component)))).toMatchObject({
        code: 'AUTHOR_COMPONENT_FAILED',
        message: `<${component.name}> is more than 64 levels deep; does it render itself?`,
      });
    }
  });

  it('counts components and primitives, and only where one is called', () => {
    const wrap = (
      leaf: ReactElement,
      times: number,
      outer: (inner: ReactElement) => ReactElement
    ): ReactElement =>
      Array.from({ length: times }).reduce<ReactElement>(outer, leaf);
    const inStack = (inner: ReactElement) => createElement(Stack, null, inner);
    const inBoth = (inner: ReactElement) => call(() => inStack(inner));
    const leaf = call(() => note('a'), 'Leaf');

    // `Composition` is level 1, so 62 more levels put the leaf at 64.
    expect(() => bodyOf(wrap(leaf, 62, inStack))).not.toThrow();
    expect(() => bodyOf(wrap(leaf, 31, inBoth))).not.toThrow();
    for (const tooDeep of [
      wrap(leaf, 63, inStack),
      inStack(wrap(leaf, 31, inBoth)),
    ]) {
      expect(errorOf(() => bodyOf(tooDeep)).message).toBe(
        '<Leaf> is more than 64 levels deep; does it render itself?'
      );
    }
    expect(() => bodyOf(wrap(note('a'), 80, inStack))).not.toThrow();
  });
});
