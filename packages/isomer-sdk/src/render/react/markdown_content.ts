/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Builder content as React elements, read from the blocks the Markdown and
// Slack surfaces read. Unstyled: a pack's stylesheet owns the look.

import { createElement, Fragment, type ReactNode, useId } from 'react';
import type {
  FootnoteDefinition,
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
import { plainText } from '../markdown/plain_text';

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

/** An element `renderMarkdownContent` emits, named by the Markdown node it renders. */
export type MarkdownContentElement =
  | { readonly type: 'blockquote' }
  | { readonly type: 'code' }
  | { readonly type: 'delete' }
  | { readonly type: 'emphasis' }
  /** The `a` in a footnote's `li` that links back to one of its references. */
  | { readonly type: 'footnoteBackReference' }
  /** The `sup` around a reference's link to its footnote. */
  | { readonly type: 'footnoteReference' }
  /** The `section` that lists the footnotes after the content; its `ol` and `li` are a `list` and its `listItem`s. */
  | { readonly type: 'footnotes' }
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

// One render's footnotes: numbered by first reference, with each reference
// counted so its definition links back to every one.
interface Footnotes {
  readonly prefix: string;
  readonly definitions: ReadonlyMap<string, FootnoteDefinition>;
  readonly order: string[];
  readonly calls: Map<string, number>;
}

interface Context {
  readonly className?: MarkdownContentOptions['className'];
  readonly listDepth: number;
  readonly notes: Footnotes;
}

const footnoteDefinitions = (
  nodes: readonly RootContent[]
): Map<string, FootnoteDefinition> => {
  const definitions = new Map<string, FootnoteDefinition>();
  const collect = (node: RootContent): void => {
    if (node.type === 'footnoteDefinition') {
      if (!definitions.has(node.identifier)) {
        definitions.set(node.identifier, node);
      }
    } else if ('children' in node) {
      (node.children as RootContent[]).forEach(collect);
    }
  };
  nodes.forEach(collect);
  return definitions;
};

const fnId = (notes: Footnotes, number: number): string =>
  `${notes.prefix}fn-${number}`;

const fnrefId = (notes: Footnotes, number: number, call: number): string =>
  `${notes.prefix}fnref-${number}${call > 1 ? `-${call}` : ''}`;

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

const footnoteReference = (
  cx: Context,
  identifier: string,
  label: string
): ReactNode => {
  const { notes } = cx;
  if (!notes.definitions.has(identifier)) {
    return label;
  }
  if (!notes.calls.has(identifier)) {
    notes.order.push(identifier);
  }
  const call = (notes.calls.get(identifier) ?? 0) + 1;
  notes.calls.set(identifier, call);
  const number = notes.order.indexOf(identifier) + 1;
  return createElement(
    'sup',
    classed(cx, { type: 'footnoteReference' }),
    createElement(
      'a',
      {
        href: `#${fnId(notes, number)}`,
        id: fnrefId(notes, number, call),
        'data-footnote-ref': '',
      },
      String(number)
    )
  );
};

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
    case 'footnoteReference':
      return footnoteReference(cx, node.identifier, plainText(node));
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

// Padded tables stay within one cell per character the parser reads, so a
// wide header over many short rows cannot multiply the authored cells.
const MAX_PADDED_CELLS = 16_384;

// Each row has the header's width, as GFM has it: a short row gains empty
// cells and a long one loses the cells past the header. A table too large to
// pad keeps each short row's authored cells.
const tableRows = (cx: Context, table: Table): ReactNode => {
  const [header, ...body] = table.children;
  const width = header?.children.length ?? 0;
  const pad = width * table.children.length <= MAX_PADDED_CELLS;
  const cells = (row: Table['children'][number], tag: 'th' | 'td'): ReactNode =>
    createElement(
      'tr',
      classed(cx, { type: 'tableRow' }),
      ...Array.from(
        { length: pad ? width : Math.min(width, row.children.length) },
        (_, index) => {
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
            ...inlines(cx, row.children[index]?.children ?? [])
          );
        }
      )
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
    default:
      return null;
  }
};

const backReferences = (
  cx: Context,
  identifier: string,
  number: number
): ReactNode[] =>
  Array.from({ length: cx.notes.calls.get(identifier) ?? 0 }, (_, index) => {
    const call = index + 1;
    return createElement(
      Fragment,
      { key: call },
      ' ',
      createElement(
        'a',
        classed(
          cx,
          { type: 'footnoteBackReference' },
          {
            href: `#${fnrefId(cx.notes, number, call)}`,
            'data-footnote-backref': '',
            'aria-label': `Back to reference ${number}${call > 1 ? `-${call}` : ''}`,
          }
        ),
        '\u21a9',
        ...(call > 1
          ? [createElement('sup', { key: 'call' }, String(call))]
          : [])
      )
    );
  });

// A definition's body, with its closing paragraph's text kept apart so the
// back-references can join it once every note has been read.
interface FootnoteBody {
  readonly content: ReactNode[];
  readonly closing: ReactNode[] | null;
}

const footnoteBody = (cx: Context, identifier: string): FootnoteBody => {
  const children = cx.notes.definitions.get(identifier)!.children;
  const last = children[children.length - 1];
  const closing = last?.type === 'paragraph' ? last : null;
  return {
    content: blocks(cx, closing ? children.slice(0, -1) : children),
    closing: closing ? inlines(cx, closing.children) : null,
  };
};

// A definition's back-references close its last paragraph, or follow its
// content when that ends in another block.
const footnoteItem = (
  cx: Context,
  identifier: string,
  number: number,
  { content, closing }: FootnoteBody
): ReactNode => {
  const links = backReferences(cx, identifier, number);
  const body = closing
    ? [
        ...content,
        createElement(
          'p',
          classed(cx, { type: 'paragraph' }),
          ...closing,
          ...links
        ),
      ]
    : [...content, ...links];
  return createElement(
    'li',
    classed(
      cx,
      { type: 'listItem' },
      { key: number, id: fnId(cx.notes, number) }
    ),
    ...keyed(body)
  );
};

// Definitions follow the content in reference order, and a definition no
// reference cites is left out. A reference inside a definition numbers the
// note it cites after the ones already listed. Every body is read before any
// back-reference is drawn, so a note cited from a later note links back to it.
const footnoteSection = (cx: Context): ReactNode => {
  const { order } = cx.notes;
  const listDepth = cx.listDepth + 1;
  const inner = { ...cx, listDepth };
  const bodies: FootnoteBody[] = [];
  for (let index = 0; index < order.length; index++) {
    bodies.push(footnoteBody(inner, order[index]!));
  }
  const listed = bodies.map((body, index) =>
    footnoteItem(inner, order[index]!, index + 1, body)
  );
  if (listed.length === 0) {
    return null;
  }
  const className = cx.className?.({ type: 'footnotes' });
  return createElement(
    'section',
    {
      className: className ? `footnotes ${className}` : 'footnotes',
      'data-footnotes': '',
      'aria-label': 'Footnotes',
    },
    createElement(
      'ol',
      classed(cx, { type: 'list', ordered: true, depth: listDepth }),
      ...listed
    )
  );
};

const MarkdownBlocks = ({
  nodes,
  className,
}: {
  readonly nodes: readonly RootContent[];
  readonly className: MarkdownContentOptions['className'];
}): ReactNode => {
  const cx: Context = {
    className,
    listDepth: 0,
    notes: {
      prefix: `${useId()}-`,
      definitions: footnoteDefinitions(nodes),
      order: [],
      calls: new Map(),
    },
  };
  const content = blocks(cx, nodes);
  return createElement(Fragment, null, ...content, footnoteSection(cx));
};

/**
 * Builder content as React elements: paragraphs, headings, lists, quotes, code, tables, and thematic breaks, with inline marks, links, images, and footnotes. Source from `md.authored` is parsed as GFM, once, as the Markdown and Slack surfaces read it.
 *
 * Links and images follow `md`'s URL policy: a blocked link keeps its label on {@link BLOCKED_HREF}, and a blocked image degrades to its alt text.
 *
 * `options.className` puts a class on each element by its {@link MarkdownContentElement}, so a pack styles them through its own handles rather than descendant selectors. Without it, the elements carry no class but a code block's `language-*`.
 */
export const renderMarkdownContent = (
  content: MarkdownContent,
  options: MarkdownContentOptions = {}
): ReactNode =>
  createElement(MarkdownBlocks, {
    nodes: resolvedMarkdownBlocks(content) as RootContent[],
    className: options.className,
  });
