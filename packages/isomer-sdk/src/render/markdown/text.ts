/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Blockquote,
  FootnoteDefinition,
  List,
  ListItem,
  PhrasingContent,
  RootContent,
  Table,
} from 'mdast';

import type { MarkdownContent } from '../../define/markdown_content';
import { BLOCKED_HREF, sanitizeParsedNavigationHref } from '../../validate/url';

import { headerWidthRows, resolvedMarkdownBlocks } from './blocks';
import { footnoteLabel, plainText } from './plain_text';

// A link whose label already reads as its destination, such as an autolink,
// prints once.
const linkSuffix = (label: string, url: string): string => {
  if (url === '' || url === BLOCKED_HREF) {
    return '';
  }
  const bare = url.replace(/^(?:mailto:|https?:\/\/(?=www\.))/i, '');
  return label === url || label === bare ? '' : ` (${url})`;
};

const inline = (nodes: readonly PhrasingContent[]): string =>
  nodes
    .map((node): string => {
      switch (node.type) {
        case 'strong':
        case 'emphasis':
        case 'delete':
          return inline(node.children);
        case 'link': {
          const label = inline(node.children);
          const suffix = linkSuffix(
            label,
            sanitizeParsedNavigationHref(node.url) ?? BLOCKED_HREF
          );
          return label === '' ? suffix.slice(2, -1) : label + suffix;
        }
        case 'break':
          return '\n';
        default:
          return plainText(node);
      }
    })
    .join('');

const indented = (text: string, prefix: string): string =>
  text.replace(/\n(?!\n|$)/g, `\n${' '.repeat(prefix.length)}`);

const listItem = (item: ListItem, marker: string): string => {
  const box =
    typeof item.checked === 'boolean' ? (item.checked ? '[x] ' : '[ ] ') : '';
  const body = item.children
    .map(block)
    .filter((text) => text !== '')
    .join(item.spread ? '\n\n' : '\n');
  return indented(`${marker}${box}${body}`, marker);
};

const list = (node: List): string => {
  const start = node.start ?? 1;
  return node.children
    .map((item, index) =>
      listItem(item, node.ordered ? `${start + index}. ` : '- ')
    )
    .join(node.spread ? '\n\n' : '\n');
};

const quote = (node: Blockquote): string =>
  blocks(node.children)
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');

const table = (node: Table): string =>
  headerWidthRows(node.children)
    .map((row) => row.map((cell) => inline(cell?.children ?? [])).join(' | '))
    .filter((row) => row.trim() !== '')
    .join('\n');

const footnote = (node: FootnoteDefinition): string =>
  `${footnoteLabel(node)}: ${blocks(node.children)}`;

const block = (node: RootContent): string => {
  switch (node.type) {
    case 'paragraph':
    case 'heading':
      return inline(node.children);
    case 'code':
    case 'html':
      return node.value;
    case 'list':
      return list(node);
    case 'blockquote':
      return quote(node);
    case 'table':
      return table(node);
    case 'thematicBreak':
      return '---';
    case 'footnoteDefinition':
      return footnote(node);
    default:
      return '';
  }
};

const blocks = (nodes: readonly RootContent[]): string =>
  nodes
    .map(block)
    .filter((text) => text !== '')
    .join('\n\n');

/**
 * Content built with `md` as plain text, for a `text` renderer: emphasis and
 * code marks dropped, a link as `label (url)`, an image as its alt text,
 * headings and paragraphs as their text, list items behind `-` or their
 * number, quotes behind `>`, and table rows with their cells joined by ` | `.
 * Source from `md.authored` is parsed as GFM and read the same way.
 */
export const markdownContentToText = (content: MarkdownContent): string =>
  blocks(resolvedMarkdownBlocks(content) as RootContent[]);
