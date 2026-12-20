/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The mdast blocks behind builder content, shared by the Slack and React
// translations so both read one parse.

import type { Definition, Nodes, PhrasingContent, RootContent } from 'mdast';

import type { MarkdownContent } from '../../define/markdown_content';

import { markdownBlocks, VERBATIM_TYPE } from './builder';
import { parseGfmBlocks } from './format';

// Each reference resolved to its document's first definition.
const withReferences = (blocks: readonly RootContent[]): RootContent[] => {
  const definitions = new Map<string, Definition>();
  const collect = (node: Nodes): void => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
    if ('children' in node) {
      node.children.forEach(collect);
    }
  };
  blocks.forEach(collect);
  if (definitions.size === 0) {
    return [...blocks];
  }
  const resolve = (node: Nodes): Nodes => {
    switch (node.type) {
      case 'linkReference':
        return {
          type: 'link',
          url: definitions.get(node.identifier)?.url ?? '',
          title: definitions.get(node.identifier)?.title,
          children: node.children.map(resolve) as PhrasingContent[],
        };
      case 'imageReference':
        return {
          type: 'image',
          url: definitions.get(node.identifier)?.url ?? '',
          title: definitions.get(node.identifier)?.title,
          alt: node.alt ?? null,
        };
      default:
        return 'children' in node
          ? ({ ...node, children: node.children.map(resolve) } as Nodes)
          : node;
    }
  };
  return blocks.map(resolve) as RootContent[];
};

// Padded tables stay within one cell per character the parser reads, so a
// wide header over many short rows cannot multiply the authored cells.
const MAX_PADDED_CELLS = 16_384;

/** Each row's cells at the header's width, as GFM reads a table: a short row gains `undefined` cells and a long one loses those past the header. A table too large to pad keeps each short row's authored cells. */
export const headerWidthRows = <TCell>(
  rows: readonly { readonly children: readonly TCell[] }[]
): (TCell | undefined)[][] => {
  const width = rows[0]?.children.length ?? 0;
  const pad = width * rows.length <= MAX_PADDED_CELLS;
  return rows.map(({ children }) =>
    Array.from(
      { length: pad ? width : Math.min(width, children.length) },
      (_, index) => children[index]
    )
  );
};

const lines = (text: string): string => text.replace(/\r\n?/g, '\n');

const literalParagraphs = (text: string): RootContent[] =>
  lines(text)
    .split(/\n[ \t]*\n/)
    .filter((paragraph) => paragraph.trim() !== '')
    .map((paragraph) => ({
      type: 'paragraph',
      children: [{ type: 'text', value: paragraph.trim() }],
    }));

const parsedBlocks = (gfm: string): RootContent[] => {
  const parsed = parseGfmBlocks(lines(gfm)) as RootContent[] | null;
  return parsed === null ? literalParagraphs(gfm) : withReferences(parsed);
};

/** GFM as mdast blocks with references resolved, typed `unknown[]` so no declaration names mdast; source past the parse budget is its literal paragraphs. */
export const gfmBlocks = (gfm: string): readonly unknown[] => parsedBlocks(gfm);

// Each parsed source is a document of its own, so its footnotes are scoped
// to it, as its references are; the label still prints as written.
const scopedFootnotes = (node: Nodes, scope: string): Nodes => {
  if (node.type === 'footnoteReference') {
    return {
      ...node,
      identifier: `${scope}${node.identifier}`,
      label: node.label ?? node.identifier,
    };
  }
  const scoped =
    node.type === 'footnoteDefinition'
      ? {
          ...node,
          identifier: `${scope}${node.identifier}`,
          label: node.label ?? node.identifier,
        }
      : node;
  return 'children' in scoped
    ? ({
        ...scoped,
        children: scoped.children.map((child) => scopedFootnotes(child, scope)),
      } as Nodes)
    : scoped;
};

/** `content` as flat mdast blocks with authored source parsed, typed `unknown[]` so no declaration names mdast. */
export const resolvedMarkdownBlocks = (
  content: MarkdownContent
): readonly unknown[] => {
  let documents = 0;
  // Markdown printed as written is read as the GFM it holds; authored source
  // that sanitizing left inert is never parsed.
  const expanded = (node: Nodes): Nodes[] => {
    if ((node.type as string) === VERBATIM_TYPE) {
      const { value, source } = node as unknown as {
        value: string;
        source?: string;
      };
      if (source !== undefined) {
        return literalParagraphs(source);
      }
      const scope = `${documents++}:`;
      return parsedBlocks(value).map((block) => scopedFootnotes(block, scope));
    }
    return 'children' in node
      ? [{ ...node, children: node.children.flatMap(expanded) } as Nodes]
      : [node];
  };
  return (markdownBlocks(content) as RootContent[]).flatMap(expanded);
};
