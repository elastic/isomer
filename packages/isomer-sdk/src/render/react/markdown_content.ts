/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Builder content as React elements, read from the blocks the Markdown and
// Slack surfaces read. Unstyled: a pack's stylesheet owns the look.

import { createElement, Fragment, type ReactNode } from 'react';
import type {
  List,
  ListItem,
  PhrasingContent,
  RootContent,
  Table,
} from 'mdast';

import type { MarkdownContent } from '../../define/markdown_content';
import {
  BLOCKED_HREF,
  sanitizeParsedAssetUrl,
  sanitizeParsedNavigationHref,
} from '../../validate/url';
import { resolvedMarkdownBlocks } from '../markdown/blocks';
import { footnoteLabel, plainText } from '../markdown/plain_text';

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

/** An element `renderMarkdownContent` emits, named by the Markdown node it renders. */
export type MarkdownContentElement =
  | { readonly type: 'blockquote' }
  | { readonly type: 'code' }
  | { readonly type: 'delete' }
  | { readonly type: 'emphasis' }
  | { readonly type: 'heading'; readonly depth: 1 | 2 | 3 | 4 | 5 | 6 }
  | { readonly type: 'image' }
  | { readonly type: 'inlineCode' }
  | { readonly type: 'link' }
  /** `depth` is 1 for a top-level list and grows by one per enclosing list. */
  | { readonly type: 'list'; readonly ordered: boolean; readonly depth: number }
  | { readonly type: 'listItem' }
  | { readonly type: 'paragraph' }
  | { readonly type: 'strong' }
  | { readonly type: 'table' }
  | { readonly type: 'tableBody' }
  | { readonly type: 'tableCell'; readonly header: boolean }
  | { readonly type: 'tableHead' }
  | { readonly type: 'tableRow' }
  | { readonly type: 'taskCheckbox'; readonly checked: boolean }
  | { readonly type: 'thematicBreak' };

export interface MarkdownContentOptions {
  /** The class for each element, as a pack resolves its own style handles; an empty or missing class adds none. */
  readonly className?: (element: MarkdownContentElement) => string | undefined;
}

interface Context {
  readonly className?: MarkdownContentOptions['className'];
  readonly listDepth: number;
}

type Props = Record<string, unknown>;

const classed = (
  cx: Context,
  element: MarkdownContentElement,
  props: Props | null = null
): Props | null => {
  const className = cx.className?.(element);
  return className ? { ...props, className } : props;
};

const keyed = (nodes: readonly ReactNode[]): ReactNode[] =>
  nodes.map((node, index) => createElement(Fragment, { key: index }, node));

const inlines = (cx: Context, nodes: readonly PhrasingContent[]): ReactNode[] =>
  keyed(nodes.map((node) => inline(cx, node)));

const inline = (cx: Context, node: PhrasingContent): ReactNode => {
  switch (node.type) {
    case 'strong':
      return createElement(
        'strong',
        classed(cx, { type: 'strong' }),
        ...inlines(cx, node.children)
      );
    case 'emphasis':
      return createElement(
        'em',
        classed(cx, { type: 'emphasis' }),
        ...inlines(cx, node.children)
      );
    case 'delete':
      return createElement(
        'del',
        classed(cx, { type: 'delete' }),
        ...inlines(cx, node.children)
      );
    case 'inlineCode':
      return createElement(
        'code',
        classed(cx, { type: 'inlineCode' }),
        node.value
      );
    case 'break':
      return createElement('br');
    case 'link':
      return createElement(
        'a',
        classed(
          cx,
          { type: 'link' },
          {
            href: sanitizeParsedNavigationHref(node.url) ?? BLOCKED_HREF,
            ...(node.title ? { title: node.title } : {}),
          }
        ),
        ...inlines(cx, node.children)
      );
    case 'image': {
      const src = sanitizeParsedAssetUrl(node.url);
      return src === null
        ? (node.alt ?? '')
        : createElement(
            'img',
            classed(
              cx,
              { type: 'image' },
              {
                src,
                alt: node.alt ?? '',
                ...(node.title ? { title: node.title } : {}),
              }
            )
          );
    }
    default:
      return plainText(node);
  }
};

const paragraphCount = (item: ListItem): number =>
  item.children.filter(({ type }) => type === 'paragraph').length;

// A spread list, a spread item, or an item with two paragraphs makes the whole list loose.
const items = (cx: Context, list: List): ReactNode[] => {
  const tight =
    list.spread !== true &&
    !list.children.some(
      (item) => item.spread === true || paragraphCount(item) > 1
    );
  return list.children.map((item, index) => listItem(cx, item, index, tight));
};

// A task item's checkbox leads its first paragraph, so a loose item keeps it on the task's line.
const listItem = (
  cx: Context,
  item: ListItem,
  key: number,
  tight: boolean
): ReactNode => {
  const checkbox =
    typeof item.checked === 'boolean'
      ? [
          createElement(
            'input',
            classed(
              cx,
              { type: 'taskCheckbox', checked: item.checked },
              {
                type: 'checkbox',
                checked: item.checked,
                disabled: true,
              }
            )
          ),
          ' ',
        ]
      : [];
  const [first, ...rest] = item.children;
  const leadsWithParagraph = first?.type === 'paragraph';
  const lead = leadsWithParagraph
    ? [...checkbox, ...inlines(cx, first.children)]
    : checkbox;
  const head =
    leadsWithParagraph && !tight
      ? [createElement('p', classed(cx, { type: 'paragraph' }), ...lead)]
      : lead;
  const body = (leadsWithParagraph ? rest : item.children).flatMap(
    (child): ReactNode[] =>
      child.type === 'paragraph' && tight
        ? inlines(cx, child.children)
        : [block(cx, child)]
  );
  return createElement(
    'li',
    classed(cx, { type: 'listItem' }, { key }),
    ...keyed([...head, ...body])
  );
};

const tableRows = (cx: Context, table: Table): ReactNode => {
  const [header, ...body] = table.children;
  const cells = (row: Table['children'][number], tag: 'th' | 'td'): ReactNode =>
    createElement(
      'tr',
      classed(cx, { type: 'tableRow' }),
      ...row.children.map((cell, index) => {
        const align = table.align?.[index];
        return createElement(
          tag,
          classed(
            cx,
            { type: 'tableCell', header: tag === 'th' },
            {
              key: index,
              ...(align ? { style: { textAlign: align } } : {}),
            }
          ),
          ...inlines(cx, cell.children)
        );
      })
    );
  return createElement(
    Fragment,
    null,
    header
      ? createElement(
          'thead',
          classed(cx, { type: 'tableHead' }, { key: 'head' }),
          cells(header, 'th')
        )
      : null,
    body.length > 0
      ? createElement(
          'tbody',
          classed(cx, { type: 'tableBody' }, { key: 'body' }),
          ...body.map((row, index) =>
            createElement(Fragment, { key: index }, cells(row, 'td'))
          )
        )
      : null
  );
};

const blocks = (cx: Context, nodes: readonly RootContent[]): ReactNode[] =>
  keyed(nodes.map((node) => block(cx, node)));

const block = (cx: Context, node: RootContent): ReactNode => {
  switch (node.type) {
    case 'paragraph':
      return createElement(
        'p',
        classed(cx, { type: 'paragraph' }),
        ...inlines(cx, node.children)
      );
    case 'heading':
      return createElement(
        HEADINGS[node.depth - 1]!,
        classed(cx, { type: 'heading', depth: node.depth }),
        ...inlines(cx, node.children)
      );
    case 'blockquote':
      return createElement(
        'blockquote',
        classed(cx, { type: 'blockquote' }),
        ...blocks(cx, node.children)
      );
    case 'list': {
      const listDepth = cx.listDepth + 1;
      return createElement(
        node.ordered ? 'ol' : 'ul',
        classed(
          cx,
          { type: 'list', ordered: node.ordered === true, depth: listDepth },
          node.ordered && node.start != null && node.start !== 1
            ? { start: node.start }
            : null
        ),
        ...items({ ...cx, listDepth }, node)
      );
    }
    case 'code':
      return createElement(
        'pre',
        classed(cx, { type: 'code' }),
        createElement(
          'code',
          node.lang ? { className: `language-${node.lang}` } : null,
          node.value
        )
      );
    case 'table':
      return createElement(
        'table',
        classed(cx, { type: 'table' }),
        tableRows(cx, node)
      );
    case 'thematicBreak':
      return createElement('hr', classed(cx, { type: 'thematicBreak' }));
    case 'html':
      return createElement('p', classed(cx, { type: 'paragraph' }), node.value);
    case 'footnoteDefinition': {
      const [first, ...rest] = node.children;
      return createElement(
        Fragment,
        null,
        createElement(
          'p',
          classed(cx, { type: 'paragraph' }),
          `${footnoteLabel(node)}: `,
          ...(first?.type === 'paragraph' ? inlines(cx, first.children) : [])
        ),
        ...blocks(cx, first?.type === 'paragraph' ? rest : node.children)
      );
    }
    default:
      return null;
  }
};

/**
 * Builder content as React elements: paragraphs, headings, lists, quotes, code, tables, and thematic breaks, with inline marks, links, and images. Source from `md.authored` is parsed as GFM, once, as the Markdown and Slack surfaces read it.
 *
 * Links and images follow `md`'s URL policy: a blocked link keeps its label on {@link BLOCKED_HREF}, and a blocked image degrades to its alt text.
 *
 * `options.className` puts a class on each element by its {@link MarkdownContentElement}, so a pack styles them through its own handles rather than descendant selectors. Without it, the elements carry no class but a code block's `language-*`.
 */
export const renderMarkdownContent = (
  content: MarkdownContent,
  options: MarkdownContentOptions = {}
): ReactNode =>
  createElement(
    Fragment,
    null,
    ...blocks(
      { className: options.className, listDepth: 0 },
      resolvedMarkdownBlocks(content) as RootContent[]
    )
  );
