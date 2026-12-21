/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Authored Markdown source made safe to print, for `md.authored`, and the GFM
// parse it shares with the Slack fallback.

import type { Definition, Nodes, Parents, Root } from 'mdast';

import {
  BLOCKED_HREF,
  sanitizeParsedAssetUrl,
  sanitizeParsedNavigationHref,
} from '../../validate/url';

import { fromMarkdown, gfm, gfmFromMarkdown } from './parsers';

// Escapes label characters that could close a `[...]` early and smuggle in a
// hostile destination of their own.
const escapeLinkLabel = (label: string): string =>
  label.replace(/[[\]\\]/g, '\\$&');

// Percent-encodes destination characters that would terminate the `(...)`
// early or read as a link title. `encodeURIComponent` leaves `(` and `)`
// unescaped by spec, so those two are mapped by hand.
const escapeLinkDestination = (href: string): string =>
  href.replace(/[()\s\\]/g, (char) => {
    if (char === '(') {
      return '%28';
    }
    if (char === ')') {
      return '%29';
    }
    return encodeURIComponent(char);
  });

const escapeParsedDestination = (href: string): string =>
  escapeLinkDestination(href.replace(/&/g, '&amp;'));

let parseOptions: Parameters<typeof fromMarkdown>[1] | undefined;

const parse = (source: string): Root =>
  fromMarkdown(
    source,
    (parseOptions ??= {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    })
  );

/** `markdown` as flat GFM mdast blocks, typed `unknown` so no declaration names mdast; `null` past the parse budget or the parser's recursion depth. */
export const parseGfmBlocks = (markdown: string): readonly unknown[] | null => {
  if (exceedsParseBudget(markdown)) {
    return null;
  }
  try {
    return parse(markdown).children;
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    return null;
  }
};

// Each pass can expose a new sink (an escaped HTML block reveals the Markdown
// inside it; a blocked link's label may close an outer `](`), so passes repeat
// until the source is stable.
const MAX_PASSES = 16;

const escapeTitle = (title: string): string =>
  `"${title.replace(/["\\]/g, '\\$&')}"`;

const offsets = (node: Nodes): [number, number] | undefined => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? undefined : [start, end];
};

const sanitizePass = (source: string): [string, Root] => {
  const root = parse(source);
  const definitions = new Map<string, Definition>();
  const pending: Nodes[] = [...root.children].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
    if ('children' in node) {
      pending.push(...[...node.children].reverse());
    }
  }

  const slice = (node: Nodes): string => {
    const range = offsets(node);
    return range ? source.slice(...range) : '';
  };

  const emitChildren = (
    start: number,
    end: number,
    children: readonly Nodes[]
  ): string => {
    let out = '';
    let cursor = start;
    for (const child of children) {
      const range = offsets(child);
      if (!range) {
        continue;
      }
      out += source.slice(cursor, range[0]) + emit(child);
      cursor = range[1];
    }
    return out + source.slice(cursor, end);
  };

  const emitLabel = (node: Parents): string => {
    const first = node.children[0];
    const last = node.children[node.children.length - 1];
    const from = first && offsets(first);
    const to = last && offsets(last);
    return from && to ? emitChildren(from[0], to[1], node.children) : '';
  };

  const rewrite = (node: Nodes): string | undefined => {
    switch (node.type) {
      case 'html':
        return slice(node).replace(/</g, '&lt;');
      case 'definition': {
        const safe =
          sanitizeParsedNavigationHref(node.url) ??
          sanitizeParsedAssetUrl(node.url);
        if (safe === node.url) {
          return undefined;
        }
        const title = node.title ? ` ${escapeTitle(node.title)}` : '';
        return `[${node.label ?? node.identifier}]: ${
          safe === null ? BLOCKED_HREF : escapeParsedDestination(safe)
        }${title}`;
      }
      case 'imageReference': {
        const definition = definitions.get(node.identifier);
        return definition && sanitizeParsedAssetUrl(definition.url) === null
          ? escapeLinkLabel(node.alt ?? '')
          : undefined;
      }
      case 'linkReference': {
        const definition = definitions.get(node.identifier);
        return definition &&
          sanitizeParsedNavigationHref(definition.url) === null &&
          sanitizeParsedAssetUrl(definition.url) !== null
          ? emitLabel(node)
          : undefined;
      }
      case 'image': {
        const safe = sanitizeParsedAssetUrl(node.url);
        if (safe === null) {
          return escapeLinkLabel(node.alt ?? '');
        }
        if (safe === node.url) {
          return undefined;
        }
        const title = node.title ? ` ${escapeTitle(node.title)}` : '';
        return `![${escapeLinkLabel(node.alt ?? '')}](${escapeParsedDestination(
          safe
        )}${title})`;
      }
      case 'link': {
        const raw = slice(node);
        const safe = sanitizeParsedNavigationHref(node.url);
        if (raw.startsWith('<')) {
          return safe === null ? raw.slice(1, -1) : undefined;
        }
        // A GFM literal (`www.x.com`) is http(s) or mailto by construction.
        if (!raw.startsWith('[')) {
          return undefined;
        }
        if (safe === null) {
          return emitLabel(node);
        }
        if (safe === node.url) {
          return undefined;
        }
        const title = node.title ? ` ${escapeTitle(node.title)}` : '';
        return `[${emitLabel(node)}](${escapeParsedDestination(safe)}${title})`;
      }
      default:
        return undefined;
    }
  };

  const emit = (node: Nodes): string => {
    const replaced = rewrite(node);
    if (replaced !== undefined) {
      return replaced;
    }
    const range = offsets(node);
    if (!range) {
      return '';
    }
    return 'children' in node
      ? emitChildren(range[0], range[1], node.children)
      : source.slice(...range);
  };

  return [emitChildren(0, source.length, root.children), root];
};

// GFM resolves a reference against any source printed beside it, so a
// definition only images may use is inlined into its own images and dropped.
const dropAssetOnlyDefinitions = (source: string, root: Root): string => {
  const nodes: Nodes[] = [];
  const pending: Nodes[] = [root];
  for (let node = pending.pop(); node; node = pending.pop()) {
    nodes.push(node);
    if ('children' in node) {
      pending.push(...[...node.children].reverse());
    }
  }
  const assetOnly = (definition: Definition | undefined): string | null =>
    definition && sanitizeParsedNavigationHref(definition.url) === null
      ? sanitizeParsedAssetUrl(definition.url)
      : null;
  const definitions = nodes.filter(
    (node): node is Definition => node.type === 'definition'
  );
  if (!definitions.some((definition) => assetOnly(definition) !== null)) {
    return source;
  }
  const first = new Map<string, Definition>();
  const starts = new Set<number>();
  for (const definition of definitions) {
    if (!first.has(definition.identifier)) {
      first.set(definition.identifier, definition);
    }
    starts.add(offsets(definition)?.[0] ?? -1);
  }
  const escapeText = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/\|/g, '\\|');
  const edits: [start: number, end: number, text: string][] = [];
  for (const node of nodes) {
    const range = offsets(node);
    if (!range) {
      continue;
    }
    const [start, end] = range;
    if (node.type === 'imageReference') {
      const definition = first.get(node.identifier);
      const url = assetOnly(definition);
      if (url !== null) {
        const title = definition!.title
          ? ` ${escapeText(escapeTitle(definition!.title))}`
          : '';
        const alt = escapeText(escapeLinkLabel(node.alt ?? ''));
        edits.push([
          start,
          end,
          `![${alt}](${escapeText(escapeParsedDestination(url))}${title})`,
        ]);
      }
    } else if (node.type === 'definition' && assetOnly(node) !== null) {
      const lineStart = source.lastIndexOf('\n', start - 1) + 1;
      const blank = source.slice(lineStart, start).trim() === '';
      const next = /^\n[ \t]*/.exec(source.slice(end));
      const after = end + (next?.[0].length ?? 0);
      if (blank && source.slice(end).trim() === '') {
        edits.push([source.slice(0, lineStart).trimEnd().length, end, '']);
      } else if (
        blank &&
        next &&
        (source[after] === '\n' || starts.has(after))
      ) {
        edits.push([lineStart, end + 1, '']);
      } else {
        // The lines after it would read differently without it.
        edits.push([
          start,
          end,
          `[${node.label ?? node.identifier}]: ${BLOCKED_HREF}`,
        ]);
      }
    }
  }
  let dropped = source;
  for (const [start, end, text] of edits.sort(([a], [b]) => b - a)) {
    dropped = dropped.slice(0, start) + text + dropped.slice(end);
  }
  return dropped;
};

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

// A fence left open would swallow whatever is printed after this source.
const closeOpenFence = (source: string, root: Root): string => {
  const last = root.children[root.children.length - 1];
  const range = last?.type === 'code' ? offsets(last) : undefined;
  const lines = range ? source.slice(...range).split(/\r\n?|\n/) : [];
  const fence = FENCE_RE.exec(lines[0] ?? '')?.[1];
  if (fence === undefined) {
    return source;
  }
  const closing = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
  return lines.length > 1 && closing.test(lines[lines.length - 1]!)
    ? source
    : `${source}\n${fence}`;
};

/** {@link sanitizeMarkdownSource}'s result, and whether it degraded to inert text. */
export const sanitizeAuthoredSource = (
  markdown: string
): { markdown: string; inert: boolean } => {
  if (exceedsParseBudget(markdown)) {
    return { markdown: inert(markdown), inert: true };
  }
  let current = markdown;
  try {
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const [next, root] = sanitizePass(current);
      // Escapes can grow source past the budget it started within.
      if (exceedsParseBudget(next)) {
        return { markdown: inert(markdown), inert: true };
      }
      if (next === current) {
        // Re-parsed by the next pass, until no asset-only definition is left.
        const dropped = dropAssetOnlyDefinitions(current, root);
        if (dropped !== current) {
          current = dropped;
          continue;
        }
        const closed = closeOpenFence(current, root);
        return exceedsParseBudget(closed)
          ? { markdown: inert(markdown), inert: true }
          : { markdown: closed, inert: false };
      }
      current = next;
    }
  } catch (error) {
    // The parser recurses per nesting level, so inline nesting deep enough
    // to exhaust the stack lands here.
    if (!(error instanceof RangeError)) {
      throw error;
    }
  }
  return { markdown: inert(current), inert: true };
};

/** Sanitizes GFM destinations and HTML; excessive syntax or length degrades to inert text. */
export const sanitizeMarkdownSource = (markdown: string): string =>
  sanitizeAuthoredSource(markdown).markdown;

// No link, image, definition, or tag can survive without `[` or `<`, and no
// fence without an unescaped `` ` `` or `~`.
export const inert = (markdown: string): string =>
  markdown.replace(/[[\]\\`~]/g, '\\$&').replace(/</g, '&lt;');

// GFM parsing is superlinear for some delimiter runs, even without nesting.
const LINE_PREFIX_RE = /^(?:[ \t>]|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t]))+/gm;
const MAX_LINE_PREFIX = 256;
// An escaped punctuation character opens nothing, so `\*` counts as one.
const INLINE_DELIMITER_RE =
  /\\[!-/:-@[-`{-~]|[[\]*`~<>|\\]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu;
const MAX_INLINE_DELIMITERS = 2048;

const MAX_PARSE_LENGTH = 16_384;

export const exceedsParseBudget = (markdown: string): boolean => {
  if (markdown.length > MAX_PARSE_LENGTH) {
    return true;
  }
  for (const [prefix] of markdown.matchAll(LINE_PREFIX_RE)) {
    if (prefix.length > MAX_LINE_PREFIX) {
      return true;
    }
  }
  let delimiters = 0;
  for (const _ of markdown.matchAll(INLINE_DELIMITER_RE)) {
    if (++delimiters > MAX_INLINE_DELIMITERS) {
      return true;
    }
  }
  return false;
};
