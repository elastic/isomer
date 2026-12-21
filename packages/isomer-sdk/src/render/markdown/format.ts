/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Authored Markdown source made safe to print, for `md.authored`, and the GFM
// parse it shares with the Slack fallback.

import type { Definition, Nodes, Parents, PhrasingContent, Root } from 'mdast';

import {
  BLOCKED_HREF,
  sanitizeParsedAssetUrl,
  sanitizeParsedNavigationHref,
} from '../../validate/url';

import { fromMarkdown, gfm, gfmFromMarkdown } from './parsers';
import { printInline } from './print';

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

const REFERENCE_TYPES = new Set([
  'definition',
  'linkReference',
  'imageReference',
]);

const hasReferences = (node: Nodes): boolean =>
  REFERENCE_TYPES.has(node.type) ||
  ('children' in node && node.children.some(hasReferences));

const CONTAINER_TYPES = new Set([
  'blockquote',
  'footnoteDefinition',
  'list',
  'listItem',
]);

const holdsOnlyDefinitions = (node: Nodes): boolean =>
  node.type === 'definition' ||
  (CONTAINER_TYPES.has(node.type) &&
    'children' in node &&
    node.children.length > 0 &&
    node.children.every(holdsOnlyDefinitions));

interface ScopeMode {
  // Each reference as its label or alt text rather than a link or image.
  readonly asText: boolean;
  // Each definition kept, pointing at `#`, rather than removed.
  readonly keepDefinitions: boolean;
}

// The modes tried in order: the first whose output parses as intended wins.
const SCOPE_MODES: readonly ScopeMode[] = [
  { asText: false, keepDefinitions: false },
  { asText: false, keepDefinitions: true },
  { asText: true, keepDefinitions: false },
  { asText: true, keepDefinitions: true },
];

// A tree as JSON with sorted keys, no positions, and adjacent text merged,
// to compare parses.
const shapeOf = (nodes: readonly Nodes[]): string =>
  JSON.stringify(nodes, (key, value: unknown) => {
    if (key === 'position') {
      return undefined;
    }
    if (!Array.isArray(value)) {
      return value !== null && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
          )
        : value;
    }
    const merged: unknown[] = [];
    for (const item of value as unknown[]) {
      const last = merged[merged.length - 1] as Nodes | undefined;
      if (
        last?.type === 'text' &&
        (item as Nodes | undefined)?.type === 'text'
      ) {
        merged[merged.length - 1] = {
          ...last,
          value: last.value + (item as { value: string }).value,
        };
      } else {
        merged.push(item);
      }
    }
    return merged;
  });

/**
 * `source` with each reference resolved against its own definitions, so no
 * reference resolves against another source's. Edits splice the source at
 * the parse's offsets; a mode is used only when its output parses to the tree
 * it intends. `null` when no mode does.
 */
const scopeReferences = (source: string, root: Root): [string, Root] | null => {
  const definitions = new Map<string, Definition>();
  const collect = (node: Nodes): void => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
    if ('children' in node) {
      node.children.forEach(collect);
    }
  };
  collect(root);
  const linkUrl = (identifier: string): string | null => {
    const definition = definitions.get(identifier);
    return definition ? sanitizeParsedNavigationHref(definition.url) : null;
  };
  const imageUrl = (identifier: string): string | null => {
    const definition = definitions.get(identifier);
    return definition ? sanitizeParsedAssetUrl(definition.url) : null;
  };
  const titleOf = (identifier: string): string | null =>
    definitions.get(identifier)?.title ?? null;

  const intended = (node: Nodes, mode: ScopeMode): Nodes[] => {
    if (!mode.keepDefinitions && holdsOnlyDefinitions(node)) {
      return [];
    }
    switch (node.type) {
      case 'definition':
        return [{ ...node, url: '#', title: null }];
      case 'linkReference': {
        const url = linkUrl(node.identifier);
        const children = node.children.flatMap((child) =>
          intended(child, mode)
        ) as PhrasingContent[];
        return url === null || mode.asText
          ? children
          : [{ type: 'link', url, title: titleOf(node.identifier), children }];
      }
      case 'imageReference': {
        const url = imageUrl(node.identifier);
        const alt = node.alt ?? '';
        return url === null || mode.asText
          ? [{ type: 'text', value: alt }]
          : [{ type: 'image', url, title: titleOf(node.identifier), alt }];
      }
      default:
        return 'children' in node
          ? [
              {
                ...node,
                children: node.children.flatMap((child) =>
                  intended(child, mode)
                ),
              } as Nodes,
            ]
          : [node];
    }
  };

  const spliced = (mode: ScopeMode): string => {
    const inCell = (printed: string, cell: boolean): string =>
      cell ? printed.replace(/\|/g, '\\|') : printed;
    const emitChildren = (
      start: number,
      end: number,
      children: readonly Nodes[],
      cell: boolean
    ): string => {
      let out = '';
      let cursor = start;
      for (const child of children) {
        const range = offsets(child);
        if (!range) {
          continue;
        }
        const gap = source.slice(cursor, range[0]);
        if (!mode.keepDefinitions && holdsOnlyDefinitions(child)) {
          // A removed block takes its line, prefix and line ending included.
          const lineEnd = gap.lastIndexOf('\n');
          out += lineEnd === -1 ? gap : gap.slice(0, lineEnd);
        } else {
          out += gap + emit(child, cell);
        }
        cursor = range[1];
      }
      return out + source.slice(cursor, end);
    };
    const emit = (node: Nodes, cell: boolean): string => {
      const range = offsets(node);
      if (!range) {
        return '';
      }
      switch (node.type) {
        case 'definition':
          return `[${node.label ?? node.identifier}]: #`;
        case 'linkReference': {
          const first = offsets(node.children[0] ?? node);
          const last = offsets(node.children[node.children.length - 1] ?? node);
          const label =
            first && last && node.children.length > 0
              ? emitChildren(first[0], last[1], node.children, cell)
              : '';
          const url = linkUrl(node.identifier);
          if (url === null || mode.asText) {
            return label;
          }
          const link = printInline({
            type: 'link',
            url,
            title: titleOf(node.identifier),
            children: [],
          });
          return `[${label}${inCell(link.slice(1), cell)}`;
        }
        case 'imageReference': {
          const url = imageUrl(node.identifier);
          const alt = node.alt ?? '';
          return inCell(
            url === null || mode.asText
              ? printInline({ type: 'text', value: alt })
              : printInline({
                  type: 'image',
                  url,
                  title: titleOf(node.identifier),
                  alt,
                }),
            cell
          );
        }
        default:
          return 'children' in node
            ? emitChildren(
                range[0],
                range[1],
                node.children,
                cell || node.type === 'tableCell'
              )
            : source.slice(...range);
      }
    };
    return emitChildren(0, source.length, root.children, false);
  };

  for (const mode of SCOPE_MODES) {
    const out = spliced(mode);
    if (exceedsParseBudget(out)) {
      continue;
    }
    const parsed = parse(out);
    if (
      shapeOf(parsed.children) ===
      shapeOf(root.children.flatMap((child) => intended(child, mode)))
    ) {
      return [out, parsed];
    }
  }
  return null;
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
        const scoped: [string, Root] | null = hasReferences(root)
          ? scopeReferences(current, root)
          : [current, root];
        if (scoped === null) {
          return { markdown: inert(markdown), inert: true };
        }
        // Removed definitions can leave blank lines at either end.
        const closed = closeOpenFence(...scoped)
          .replace(/^(?:[ \t]*(?:\r\n?|\n))+/, '')
          .trimEnd();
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
