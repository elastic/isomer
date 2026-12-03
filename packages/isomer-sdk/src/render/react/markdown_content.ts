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

// One render's footnotes: numbered by first reference, with each reference
// counted so its definition links back to every one.
interface Footnotes {
  readonly prefix: string;
  readonly definitions: ReadonlyMap<string, FootnoteDefinition>;
  readonly order: string[];
  readonly calls: Map<string, number>;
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

const keyed = (nodes: readonly ReactNode[]): ReactNode[] =>
  nodes.map((node, index) => createElement(Fragment, { key: index }, node));

const inlines = (
  nodes: readonly PhrasingContent[],
  notes: Footnotes
): ReactNode[] => keyed(nodes.map((node) => inline(node, notes)));

const footnoteReference = (
  identifier: string,
  label: string,
  notes: Footnotes
): ReactNode => {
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
    null,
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

const inline = (node: PhrasingContent, notes: Footnotes): ReactNode => {
  switch (node.type) {
    case 'strong':
      return createElement('strong', null, ...inlines(node.children, notes));
    case 'emphasis':
      return createElement('em', null, ...inlines(node.children, notes));
    case 'delete':
      return createElement('del', null, ...inlines(node.children, notes));
    case 'inlineCode':
      return createElement('code', null, node.value);
    case 'break':
      return createElement('br');
    case 'link':
      return createElement(
        'a',
        {
          href: sanitizeParsedNavigationHref(node.url) ?? BLOCKED_HREF,
          ...(node.title ? { title: node.title } : {}),
        },
        ...inlines(node.children, notes)
      );
    case 'footnoteReference':
      return footnoteReference(node.identifier, plainText(node), notes);
    case 'image': {
      const src = sanitizeParsedAssetUrl(node.url);
      return src === null
        ? (node.alt ?? '')
        : createElement('img', {
            src,
            alt: node.alt ?? '',
            ...(node.title ? { title: node.title } : {}),
          });
    }
    default:
      return plainText(node);
  }
};

const paragraphCount = (item: ListItem): number =>
  item.children.filter(({ type }) => type === 'paragraph').length;

// A spread list, a spread item, or an item with two paragraphs makes the whole list loose.
const items = (list: List, notes: Footnotes): ReactNode[] => {
  const tight =
    list.spread !== true &&
    !list.children.some(
      (item) => item.spread === true || paragraphCount(item) > 1
    );
  return list.children.map((item, index) =>
    listItem(item, index, tight, notes)
  );
};

// A task item's checkbox leads its first paragraph, so a loose item keeps it on the task's line.
const listItem = (
  item: ListItem,
  key: number,
  tight: boolean,
  notes: Footnotes
): ReactNode => {
  const checkbox =
    typeof item.checked === 'boolean'
      ? [
          createElement('input', {
            type: 'checkbox',
            checked: item.checked,
            disabled: true,
          }),
          ' ',
        ]
      : [];
  const [first, ...rest] = item.children;
  const leadsWithParagraph = first?.type === 'paragraph';
  const lead = leadsWithParagraph
    ? [...checkbox, ...inlines(first.children, notes)]
    : checkbox;
  const head =
    leadsWithParagraph && !tight ? [createElement('p', null, ...lead)] : lead;
  const body = (leadsWithParagraph ? rest : item.children).flatMap(
    (child): ReactNode[] =>
      child.type === 'paragraph' && tight
        ? inlines(child.children, notes)
        : [block(child, notes)]
  );
  return createElement('li', { key }, ...keyed([...head, ...body]));
};

// Each row has the header's width, as GFM has it: a short row gains empty
// cells and a long one loses the cells past the header.
const tableRows = (table: Table, notes: Footnotes): ReactNode => {
  const [header, ...body] = table.children;
  const width = header?.children.length ?? 0;
  const cells = (row: Table['children'][number], tag: 'th' | 'td'): ReactNode =>
    createElement(
      'tr',
      null,
      ...Array.from({ length: width }, (_, index) => {
        const align = table.align?.[index];
        return createElement(
          tag,
          {
            key: index,
            ...(align ? { style: { textAlign: align } } : {}),
          },
          ...inlines(row.children[index]?.children ?? [], notes)
        );
      })
    );
  return createElement(
    Fragment,
    null,
    header
      ? createElement('thead', { key: 'head' }, cells(header, 'th'))
      : null,
    body.length > 0
      ? createElement(
          'tbody',
          { key: 'body' },
          ...body.map((row, index) =>
            createElement(Fragment, { key: index }, cells(row, 'td'))
          )
        )
      : null
  );
};

const blocks = (nodes: readonly RootContent[], notes: Footnotes): ReactNode[] =>
  keyed(nodes.map((node) => block(node, notes)));

const block = (node: RootContent, notes: Footnotes): ReactNode => {
  switch (node.type) {
    case 'paragraph':
      return createElement('p', null, ...inlines(node.children, notes));
    case 'heading':
      return createElement(
        HEADINGS[node.depth - 1]!,
        null,
        ...inlines(node.children, notes)
      );
    case 'blockquote':
      return createElement('blockquote', null, ...blocks(node.children, notes));
    case 'list':
      return createElement(
        node.ordered ? 'ol' : 'ul',
        node.ordered && node.start != null && node.start !== 1
          ? { start: node.start }
          : null,
        ...items(node, notes)
      );
    case 'code':
      return createElement(
        'pre',
        null,
        createElement(
          'code',
          node.lang ? { className: `language-${node.lang}` } : null,
          node.value
        )
      );
    case 'table':
      return createElement('table', null, tableRows(node, notes));
    case 'thematicBreak':
      return createElement('hr');
    case 'html':
      return createElement('p', null, node.value);
    default:
      return null;
  }
};

const backReferences = (
  identifier: string,
  number: number,
  notes: Footnotes
): ReactNode[] =>
  Array.from({ length: notes.calls.get(identifier) ?? 0 }, (_, index) => {
    const call = index + 1;
    return createElement(
      Fragment,
      { key: call },
      ' ',
      createElement(
        'a',
        {
          href: `#${fnrefId(notes, number, call)}`,
          'data-footnote-backref': '',
          'aria-label': `Back to reference ${number}${call > 1 ? `-${call}` : ''}`,
        },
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

const footnoteBody = (identifier: string, notes: Footnotes): FootnoteBody => {
  const children = notes.definitions.get(identifier)!.children;
  const last = children[children.length - 1];
  const closing = last?.type === 'paragraph' ? last : null;
  return {
    content: blocks(closing ? children.slice(0, -1) : children, notes),
    closing: closing ? inlines(closing.children, notes) : null,
  };
};

// A definition's back-references close its last paragraph, or follow its
// content when that ends in another block.
const footnoteItem = (
  identifier: string,
  number: number,
  { content, closing }: FootnoteBody,
  notes: Footnotes
): ReactNode => {
  const links = backReferences(identifier, number, notes);
  const body = closing
    ? [...content, createElement('p', null, ...closing, ...links)]
    : [...content, ...links];
  return createElement(
    'li',
    { key: number, id: fnId(notes, number) },
    ...keyed(body)
  );
};

// Definitions follow the content in reference order, and a definition no
// reference cites is left out. A reference inside a definition numbers the
// note it cites after the ones already listed. Every body is read before any
// back-reference is drawn, so a note cited from a later note links back to it.
const footnoteSection = (notes: Footnotes): ReactNode => {
  const bodies: FootnoteBody[] = [];
  for (let index = 0; index < notes.order.length; index++) {
    bodies.push(footnoteBody(notes.order[index]!, notes));
  }
  const listed = bodies.map((body, index) =>
    footnoteItem(notes.order[index]!, index + 1, body, notes)
  );
  return listed.length === 0
    ? null
    : createElement(
        'section',
        {
          className: 'footnotes',
          'data-footnotes': '',
          'aria-label': 'Footnotes',
        },
        createElement('ol', null, ...listed)
      );
};

const MarkdownBlocks = ({
  nodes,
}: {
  readonly nodes: readonly RootContent[];
}): ReactNode => {
  const notes: Footnotes = {
    prefix: `${useId()}-`,
    definitions: footnoteDefinitions(nodes),
    order: [],
    calls: new Map(),
  };
  const content = blocks(nodes, notes);
  return createElement(Fragment, null, ...content, footnoteSection(notes));
};

/**
 * Builder content as React elements: paragraphs, headings, lists, quotes, code, tables, and thematic breaks, with inline marks, links, images, and footnotes. Source from `md.authored` is parsed as GFM, once, as the Markdown and Slack surfaces read it.
 *
 * Links and images follow `md`'s URL policy: a blocked link keeps its label on {@link BLOCKED_HREF}, and a blocked image degrades to its alt text.
 */
export const renderMarkdownContent = (content: MarkdownContent): ReactNode =>
  createElement(MarkdownBlocks, {
    nodes: resolvedMarkdownBlocks(content) as RootContent[],
  });
