/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  definePrimitive,
  type PrimitiveDefinition,
  type PrimitiveNode,
} from '../define/primitive_module';
import { assetUrl, navigationHref, urlPolicyOf } from '../validate/url';

import { createPrimitiveDispatcher } from './primitive_dispatch';
import { urlFieldSanitizer } from './url_fields';

const HOSTILE_HREF = 'data:text/html,<script>alert(1)</script>';
const HOSTILE_SRC = 'blob:https://evil.example/x';

// What the `react` renderer receives for `node`, or `null` when it is not
// called because sanitizing dropped the node.
const renderedNode = (
  schema: z.ZodObject,
  node: object,
  sanitize?: PrimitiveDefinition<PrimitiveNode>['sanitize']
) => {
  let seen: PrimitiveNode | null = null;
  const dispatcher = createPrimitiveDispatcher([
    definePrimitive({
      type: 'probe',
      catalog: {
        type: 'probe',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'probe' },
      },
      examples: [],
      schema,
      renderers: {
        react: (rendered) => {
          seen = rendered;
          return null;
        },
        text: () => '',
        markdown: () => [],
      },
      ...(sanitize ? { sanitize } : {}),
    }),
  ]);
  dispatcher.renderReact(node as PrimitiveNode);
  const first = seen;
  seen = null;
  dispatcher.renderReact(node as PrimitiveNode);
  if (!sanitize) {
    // Every pass of a render reads one copy of the node.
    expect(seen).toBe(first);
  }
  return first;
};

describe('URL fields without a sanitize hook', () => {
  interface Linked extends PrimitiveNode {
    type: 'probe';
    href: string;
    src: string;
  }

  const linked = definePrimitive<Linked>({
    type: 'probe',
    catalog: {
      type: 'probe',
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: { type: 'probe' },
    },
    examples: [],
    schema: z.object({
      type: z.literal('probe'),
      href: navigationHref(),
      src: assetUrl(),
    }),
    renderers: {
      react: (node) =>
        createElement(
          'a',
          { href: node.href },
          createElement('img', { src: node.src, alt: 'x' })
        ),
      text: () => '',
      markdown: () => [],
    },
  });
  const dispatcher = createPrimitiveDispatcher([linked]);
  const render = (node: Linked) =>
    renderToStaticMarkup(
      createElement('div', null, dispatcher.renderReact(node))
    );

  it('drops a node whose required asset fails on react', () => {
    expect(
      render({ type: 'probe', href: HOSTILE_HREF, src: HOSTILE_SRC })
    ).toBe('<div></div>');
  });

  it('blocks a failing href and keeps the node', () => {
    const html = render({ type: 'probe', href: HOSTILE_HREF, src: '/a.png' });
    expect(html).toContain('<a href="#">');
    expect(html).toContain('<img src="/a.png"');
  });

  it('renders passing URLs, trimmed of control characters', () => {
    const html = render({
      type: 'probe',
      href: ' https://a.example/\t',
      src: '/a.png',
    });
    expect(html).toContain('<a href="https://a.example/">');
    expect(html).toContain('<img src="/a.png"');
  });
});

describe('URL field sanitizing', () => {
  it('removes a failing optional asset and blocks a failing optional href', () => {
    const schema = z.object({
      type: z.literal('probe'),
      href: navigationHref().optional(),
      src: assetUrl().optional(),
    });
    expect(
      renderedNode(schema, {
        type: 'probe',
        href: 'javascript:alert(1)',
        src: HOSTILE_SRC,
      })
    ).toEqual({ type: 'probe', href: '#' });
    expect(renderedNode(schema, { type: 'probe' })).toEqual({ type: 'probe' });
  });

  it('sanitizes each item of an array', () => {
    const schema = z.object({
      type: z.literal('probe'),
      links: z.array(z.object({ label: z.string(), href: navigationHref() })),
    });
    expect(
      renderedNode(schema, {
        type: 'probe',
        links: [
          { label: 'a', href: 'https://a.example/' },
          { label: 'b', href: HOSTILE_HREF },
        ],
      })
    ).toEqual({
      type: 'probe',
      links: [
        { label: 'a', href: 'https://a.example/' },
        { label: 'b', href: '#' },
      ],
    });
  });

  it('drops the node when an array item’s required asset fails', () => {
    const schema = z.object({
      type: z.literal('probe'),
      images: z.array(z.object({ src: assetUrl() })),
    });
    expect(
      renderedNode(schema, {
        type: 'probe',
        images: [{ src: '/a.png' }, { src: HOSTILE_SRC }],
      })
    ).toBeNull();
  });

  it('sanitizes a nested object, removing an optional asset inside it', () => {
    const schema = z.object({
      type: z.literal('probe'),
      card: z
        .object({
          media: z.object({ src: assetUrl().optional(), alt: z.string() }),
          link: z.object({ href: navigationHref() }).optional(),
        })
        .optional(),
    });
    expect(
      renderedNode(schema, {
        type: 'probe',
        card: {
          media: { src: 'data:text/html,x', alt: 'x' },
          link: { href: '//evil.example' },
        },
      })
    ).toEqual({
      type: 'probe',
      card: { media: { alt: 'x' }, link: { href: '#' } },
    });
  });

  it('blocks a non-string value in a URL field of an unvalidated node', () => {
    const schema = z.object({
      type: z.literal('probe'),
      href: navigationHref(),
    });
    expect(
      renderedNode(schema, { type: 'probe', href: { toString: () => 'x' } })
    ).toEqual({ type: 'probe', href: '#' });
  });

  it('returns a node with nothing to change as the same reference', () => {
    const schema = z.object({
      type: z.literal('probe'),
      links: z.array(z.object({ href: navigationHref() })),
    });
    const node = { type: 'probe', links: [{ href: '/a' }] };
    expect(renderedNode(schema, node)).toBe(node);
  });

  it('finds the field through methods chained after the helper', () => {
    const schema = z.object({
      type: z.literal('probe'),
      a: navigationHref().max(10).describe('A.'),
      b: navigationHref({ max: 50 }).nullable().optional(),
      c: assetUrl().meta({ title: 'C' }).default('/c.png'),
      d: navigationHref()
        .refine(() => true)
        .readonly(),
    });
    expect(
      renderedNode(schema, {
        type: 'probe',
        a: HOSTILE_HREF,
        b: HOSTILE_HREF,
        c: HOSTILE_SRC,
        d: HOSTILE_HREF,
      })
    ).toEqual({ type: 'probe', a: '#', b: '#', d: '#' });
  });

  it('finds the field through catch, prefault and nonoptional', () => {
    const schema = z.object({
      type: z.literal('probe'),
      a: navigationHref().catch('#'),
      b: assetUrl().prefault('/b.png'),
      c: assetUrl().optional().nonoptional(),
    });
    expect(
      renderedNode(schema, {
        type: 'probe',
        a: HOSTILE_HREF,
        b: HOSTILE_SRC,
        c: '/c.png',
      })
    ).toEqual({ type: 'probe', a: '#', c: '/c.png' });
    expect(
      renderedNode(schema, { type: 'probe', a: '/a', c: HOSTILE_SRC })
    ).toBeNull();
  });

  it('sanitizes every level of a schema that refers back to itself', () => {
    const item = z.object({
      href: navigationHref(),
      get items() {
        return z.array(item).optional();
      },
    });
    const schema = z.object({ type: z.literal('probe'), items: z.array(item) });
    expect(
      renderedNode(schema, {
        type: 'probe',
        items: [{ href: '/a', items: [{ href: HOSTILE_HREF }] }],
      })
    ).toEqual({
      type: 'probe',
      items: [{ href: '/a', items: [{ href: '#' }] }],
    });
  });

  it('walks a deeply nested node and drops one that refers to itself', () => {
    const item = z.object({
      href: navigationHref(),
      get items() {
        return z.array(item).optional();
      },
    });
    const schema = z.object({ type: z.literal('probe'), items: z.array(item) });
    const chain = (bottom: string) => {
      let deep: Record<string, unknown> = { href: bottom };
      for (let level = 0; level < 20_000; level += 1) {
        deep = { href: '/a', items: [deep] };
      }
      return { type: 'probe', items: [deep] };
    };
    const safe = chain('/b');
    expect(renderedNode(schema, safe)).toBe(safe);
    let bottom = renderedNode(schema, chain(HOSTILE_HREF)) as unknown as {
      href: string;
      items?: unknown[];
    };
    bottom = bottom.items![0] as typeof bottom;
    while (bottom.items) {
      bottom = bottom.items[0] as typeof bottom;
    }
    expect(bottom.href).toBe('#');
    const cyclic: Record<string, unknown> = { href: '/a' };
    cyclic.items = [cyclic];
    expect(renderedNode(schema, { type: 'probe', items: [cyclic] })).toBeNull();
  });

  it('walks a sparse array and a very wide one', () => {
    const schema = z.object({
      type: z.literal('probe'),
      links: z.array(navigationHref().optional()),
    });
    const sparse = new Array<unknown>(2);
    sparse[1] = HOSTILE_HREF;
    expect(renderedNode(schema, { type: 'probe', links: sparse })).toEqual({
      type: 'probe',
      links: [undefined, '#'],
    });
    const wide = Array.from({ length: 200_000 }, () => '/a');
    wide.push(HOSTILE_HREF);
    const links = (
      renderedNode(schema, { type: 'probe', links: wide }) as unknown as {
        links: string[];
      }
    ).links;
    expect(links).toHaveLength(200_001);
    expect(links.at(-1)).toBe('#');
  });

  it('reports blocked hrefs in a deep chain to a hook in linear time', () => {
    const item = z.object({
      href: navigationHref(),
      get items() {
        return z.array(item).optional();
      },
    });
    const depth = 20_000;
    let deep: Record<string, unknown> = { href: HOSTILE_HREF };
    for (let level = 0; level < depth; level += 1) {
      deep = { href: HOSTILE_HREF, items: [deep] };
    }
    const bottom: (string | number)[] = ['items', 0];
    for (let level = 0; level < depth; level += 1) {
      bottom.push('items', 0);
    }
    let answers: boolean[] = [];
    renderedNode(
      z.object({ type: z.literal('probe'), items: z.array(item) }),
      { type: 'probe', items: [deep] },
      (node, context) => {
        answers = [
          context!.isNavigationHrefBlocked(['items', 0, 'href']),
          context!.isNavigationHrefBlocked([...bottom, 'href']),
          context!.isNavigationHrefBlocked([...bottom, 'items']),
        ];
        return node;
      }
    );
    expect(answers).toEqual([true, true, false]);
  });

  it('checks a node again after it changes', () => {
    const sanitize = urlFieldSanitizer<Record<string, unknown>>(
      z.object({
        type: z.literal('probe'),
        title: z.string(),
        href: navigationHref(),
      })
    )!;
    const node: Record<string, unknown> = {
      type: 'probe',
      title: 'a',
      href: '/a',
    };
    expect(sanitize(node)).toBe(node);
    node.href = HOSTILE_HREF;
    const first = sanitize(node);
    expect(first).toEqual({ type: 'probe', title: 'a', href: '#' });
    expect(sanitize(node)).toBe(first);
    node.title = 'b';
    expect(sanitize(node)).toEqual({ type: 'probe', title: 'b', href: '#' });
    node.href = '/c';
    expect(sanitize(node)).toBe(node);
  });

  it('runs before the primitive’s own sanitize', () => {
    const seen: unknown[] = [];
    expect(
      renderedNode(
        z.object({ type: z.literal('probe'), href: navigationHref() }),
        { type: 'probe', href: HOSTILE_HREF },
        (node) => {
          const { href } = node as PrimitiveNode & { href: string };
          seen.push(href);
          return { ...node, href: `${href}!` } as PrimitiveNode;
        }
      )
    ).toEqual({ type: 'probe', href: '#!' });
    expect(seen).toEqual(['#', '#']);
  });

  it('reports blocked href paths to the hook on each pass', () => {
    const seen: unknown[] = [];
    const definition = definePrimitive<
      PrimitiveNode & {
        type: 'probe';
        links: { href: string }[];
        href: string;
      }
    >({
      type: 'probe',
      catalog: {
        type: 'probe',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'probe' },
      },
      examples: [],
      schema: z.object({
        type: z.literal('probe'),
        links: z.array(z.object({ href: navigationHref() })),
        href: navigationHref(),
      }),
      sanitize: (node, context) => {
        seen.push({
          node,
          first: context?.isNavigationHrefBlocked(['links', 0, 'href']),
          second: context?.isNavigationHrefBlocked(['links', 1, 'href']),
          root: context?.isNavigationHrefBlocked(['href']),
          wrongPath: context?.isNavigationHrefBlocked(['links', '0', 'href']),
        });
        return node;
      },
      renderers: {
        react: () => null,
        text: () => '',
        markdown: () => [],
      },
    });
    const dispatcher = createPrimitiveDispatcher([definition]);
    const node = {
      type: 'probe',
      links: [{ href: HOSTILE_HREF }, { href: ' # ' }],
      href: '#',
    };
    dispatcher.renderReact(node);
    dispatcher.renderReact(node);
    node.links[0]!.href = '#';
    dispatcher.renderReact(node);
    expect(seen).toEqual([
      {
        node: {
          type: 'probe',
          links: [{ href: '#' }, { href: '#' }],
          href: '#',
        },
        first: true,
        second: false,
        root: false,
        wrongPath: false,
      },
      {
        node: {
          type: 'probe',
          links: [{ href: '#' }, { href: '#' }],
          href: '#',
        },
        first: true,
        second: false,
        root: false,
        wrongPath: false,
      },
      {
        node: {
          type: 'probe',
          links: [{ href: '#' }, { href: '#' }],
          href: '#',
        },
        first: false,
        second: false,
        root: false,
        wrongPath: false,
      },
    ]);
  });

  it('skips the primitive’s own sanitize for a dropped node', () => {
    let called = false;
    expect(
      renderedNode(
        z.object({ type: z.literal('probe'), src: assetUrl() }),
        { type: 'probe', src: HOSTILE_SRC },
        (node) => {
          called = true;
          return node;
        }
      )
    ).toBeNull();
    expect(called).toBe(false);
  });

  it('leaves a plain string field alone', () => {
    const node = { type: 'probe', href: HOSTILE_HREF };
    expect(
      renderedNode(
        z.object({ type: z.literal('probe'), href: z.string() }),
        node
      )
    ).toBe(node);
  });
});

describe('urlPolicyOf', () => {
  it('reads the policy a URL helper declares', () => {
    expect(urlPolicyOf(navigationHref())).toBe('navigation');
    expect(urlPolicyOf(assetUrl({ max: 10 }).describe('x'))).toBe('asset');
    expect(urlPolicyOf(z.string())).toBeUndefined();
  });

  it('keeps the policy out of the JSON Schema', () => {
    expect(z.toJSONSchema(navigationHref())).toEqual(
      z.toJSONSchema(z.string().min(1).describe(navigationHref().description!))
    );
  });
});
