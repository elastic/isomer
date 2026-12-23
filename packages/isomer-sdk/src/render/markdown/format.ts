/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Authored Markdown source made safe to print, for `md.authored`, and the GFM
// parse it shares with the Slack fallback.

import type {
  Definition,
  Image,
  Link,
  Nodes,
  Parents,
  Root,
  Text,
} from 'mdast';
import type { Handle, Options } from 'mdast-util-to-markdown';

import {
  BLOCKED_HREF,
  sanitizeNavigationHref,
  sanitizeParsedAssetUrl,
  sanitizeParsedNavigationHref,
} from '../../validate/url';

import {
  defaultHandlers,
  fromMarkdown,
  gfm,
  gfmFromMarkdown,
  gfmToMarkdown,
  toMarkdown,
} from './parsers';

const LABEL_END = '](';

// Some parsers drop a label's bracket escapes and parse it again, where `\](`
// would open a destination. A reference for the `]` reads the same everywhere.
const hardenLabel = (markdown: string): string =>
  markdown.replace(/(?<!\\)((?:\\\\)*)\\\](?=\()/g, '$1&#93;');

const MAX_DESTINATION = 256;
// As far as a scheme or `//` could reach, tabs in it included.
const DESTINATION_RE = /^\([\s>]*<?((?:[^\s<>)]|\t){0,256})/;

// Whether `markdown` starts with a `(` whose destination the policy blocks.
const opensBlocked = (markdown: string): boolean => {
  const destination = DESTINATION_RE.exec(markdown)?.[1] ?? '';
  return (
    destination.length === MAX_DESTINATION ||
    (destination !== '' &&
      sanitizeNavigationHref(
        destination.replace(/\\(?=[!-/:-@[-`{-~])/g, '')
      ) === null)
  );
};

// Text GFM keeps as text can be a link elsewhere: around a nested link, after
// a bare autolink, or across table cells. Prose with any other destination
// prints as written.
const hardenText = (markdown: string, inert = ']&#40;'): string =>
  markdown.replace(/\]\(/g, (written, offset: number) =>
    opensBlocked(markdown.slice(offset + 1)) ? inert : written
  );

// The `](destination "title")` after a label, where only the first `](` is its
// own. A parser that opened an earlier `[` would take the next.
const hardenTail = (tail: string): string => {
  // A label's last line break leaves its indentation before the `]`.
  const end = tail.indexOf(LABEL_END) + LABEL_END.length;
  return tail.slice(0, end) + hardenText(tail.slice(end));
};

// A reference followed by `(` can be a link elsewhere, a footnote's above all.
const hardenAfterReference = (markdown: string): string =>
  opensBlocked(markdown) ? `&#40;${markdown.slice(1)}` : markdown;

// They also misread code fenced by several backticks, so in a label it prints
// as text when it holds `](`.
const withoutFencedLabelEnds = <TNode extends Nodes>(node: TNode): TNode => {
  if (node.type === 'inlineCode') {
    return node.value.includes('`') && node.value.includes(LABEL_END)
      ? ({ type: 'text', value: node.value } as Nodes as TNode)
      : node;
  }
  return 'children' in node
    ? { ...node, children: node.children.map(withoutFencedLabelEnds) }
    : node;
};

/** Printers that keep a link's label and an image's alt inert when a parser reads them twice. */
export const LABEL_HANDLERS: Record<'image' | 'link' | 'text', Handle> = {
  text: (node: Text, parent, state, info) => {
    const text = defaultHandlers.text(node, parent, state, info);
    return state.stack.includes('label') ? hardenLabel(text) : text;
  },
  image: (node: Image, ...rest) => {
    const image = hardenLabel(defaultHandlers.image(node, ...rest));
    const end = image.indexOf(LABEL_END);
    return image.slice(0, end) + hardenTail(image.slice(end));
  },
  link: (node: Link, ...rest) =>
    defaultHandlers.link(withoutFencedLabelEnds(node), ...rest),
};

/** The GFM printer's options, shared with `serializeMarkdown`. */
export const PRINT_OPTIONS: Options = {
  bullet: '-',
  // With `*`, emphasis around strong prints `***x***`, which the Slack
  // fallback cannot split. `_` costs character references around emphasis
  // inside a word.
  emphasis: '_',
  fence: '`',
  listItemIndent: 'one',
  rule: '-',
  strong: '*',
  handlers: LABEL_HANDLERS,
  extensions: [gfmToMarkdown({ tablePipeAlign: false })],
};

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

// One inline node on one line, for a heading or table cell to hold.
const printInline = (node: Nodes): string =>
  toMarkdown(node, PRINT_OPTIONS)
    .replace(/\n$/, '')
    .replace(/\r\n?|\n/g, '&#10;')
    .replace(/\|/g, '&#124;');

const offsets = (node: Nodes): [number, number] | undefined => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? undefined : [start, end];
};

// A definition's label and `:`, captured, then its destination, which may
// start on the next line of the same container.
const DEFINITION_DESTINATION_RE =
  /^(\[(?:[^\\\]]|\\[\s\S])*\]:)[ \t]*(?:(?:\r\n|\r|\n)[ \t>]*)?(?:<(?:[^\\>\r\n]|\\[\s\S])*>|\S+)/;

// A parser without footnotes reads `[^1]: dest` as a link definition. Text after
// a blocked destination keeps the note prose.
const blockFootnoteDestination = (footnote: string, next: string): string => {
  const [head, label] = DEFINITION_DESTINATION_RE.exec(footnote) ?? [];
  if (head === undefined || label === undefined) {
    // An empty note would take its destination from the next line.
    return opensBlocked(`(${next}`)
      ? `${footnote.trimEnd()} &#32; &#32;`
      : footnote;
  }
  const rest = footnote.slice(head.length);
  return /^[ \t]*(?:$|[\r\n"'(])/.test(rest) &&
    opensBlocked(`(${head.slice(label.length)}`)
    ? `${head} &#32;${rest}`
    : footnote;
};

const isLink = ({ type }: Nodes): boolean =>
  type === 'link' || type === 'linkReference';

const sanitizePass = (source: string): [string, Root] => {
  const root = parse(source);
  const definitions = new Map<string, Definition>();
  const slice = (node: Nodes): string => {
    const range = offsets(node);
    return range ? source.slice(...range) : '';
  };
  const inLabel = new Set<Nodes>();
  const pending: Nodes[] = [...root.children].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    }
    if ('children' in node) {
      pending.push(...[...node.children].reverse());
      // A bare or `<...>` autolink has no label.
      if (inLabel.has(node) || (isLink(node) && slice(node).startsWith('['))) {
        node.children.forEach((child) => inLabel.add(child));
      }
    }
  }

  const emitChildren = (
    start: number,
    end: number,
    children: readonly Nodes[]
  ): string => {
    let out = '';
    let cursor = start;
    let afterReference = false;
    let hasUnplaced = false;
    const append = (text: string): void => {
      if (text !== '') {
        out += afterReference ? hardenAfterReference(text) : text;
        afterReference = false;
      }
    };
    // Text the parser split around a bare autolink has no position of its own.
    const appendGap = (to: number): void => {
      const gap = source.slice(cursor, to);
      append(hasUnplaced ? hardenText(gap) : gap);
      hasUnplaced = false;
    };
    for (const child of children) {
      const range = offsets(child);
      if (!range) {
        hasUnplaced = true;
        continue;
      }
      appendGap(range[0]);
      append(emit(child));
      cursor = range[1];
      afterReference = child.type.endsWith('Reference');
    }
    appendGap(end);
    return out;
  };

  // A link's label, emitted, and whatever follows it as written.
  const emitLink = (node: Parents): { label: string; tail: string } => {
    const raw = slice(node);
    const [start = 0] = offsets(node) ?? [];
    const from = node.children[0] && offsets(node.children[0]);
    const last = node.children[node.children.length - 1];
    const to = last && offsets(last);
    return from && to
      ? {
          label: emitChildren(from[0], to[1], node.children),
          tail: raw.slice(to[1] - start),
        }
      : { label: '', tail: raw.slice(1) };
  };

  const rewrite = (node: Nodes): string | undefined => {
    switch (node.type) {
      case 'text':
        return hardenText(
          inLabel.has(node) ? hardenLabel(slice(node)) : slice(node)
        );
      case 'inlineCode': {
        if (
          !inLabel.has(node) ||
          !node.value.includes(LABEL_END) ||
          !slice(node).startsWith('``')
        ) {
          return undefined;
        }
        // Printed as a label, then taken out of its `[` and `]()`.
        const { value } = node;
        const children: Link['children'] = [{ type: 'text', value }];
        return printInline({ type: 'link', url: '', children }).slice(1, -3);
      }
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
        const alt = node.alt ?? '';
        if (!definition) {
          return undefined;
        }
        const { url, title } = definition;
        if (sanitizeParsedAssetUrl(url) === null) {
          return escapeLinkLabel(alt);
        }
        return slice(node).includes(LABEL_END)
          ? printInline({ type: 'image', url, title, alt })
          : undefined;
      }
      case 'linkReference': {
        const definition = definitions.get(node.identifier);
        if (!definition) {
          return undefined;
        }
        const { label, tail } = emitLink(node);
        const safe = sanitizeParsedNavigationHref(definition.url);
        if (safe === null && sanitizeParsedAssetUrl(definition.url) !== null) {
          return label;
        }
        const raw = `[${label}${tail}`;
        // A changed label no longer names its definition.
        const renamed = node.referenceType !== 'full' && raw !== slice(node);
        if (!renamed && !tail.includes(LABEL_END)) {
          return raw;
        }
        const end = printInline({
          type: 'link',
          url: safe ?? BLOCKED_HREF,
          title: definition.title,
          children: [],
        });
        return `[${label}${end.slice(1)}`;
      }
      case 'image': {
        const safe = sanitizeParsedAssetUrl(node.url);
        if (safe === null) {
          return escapeLinkLabel(node.alt ?? '');
        }
        if (safe === node.url) {
          // One `](` is its own.
          return slice(node).split(LABEL_END).length > 2
            ? printInline(node)
            : undefined;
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
          if (safe === null) {
            return raw.slice(1, -1);
          }
          // Only an earlier `[` could end inside it.
          const [start] = offsets(node)!;
          const paragraph = source.lastIndexOf('\n\n', start) + 1;
          return source.slice(paragraph, start).includes('[')
            ? hardenText(raw, '%5D(')
            : raw;
        }
        // A GFM literal (`www.x.com`) is http(s) or mailto by construction.
        // Text printed as references would join it, so it gets its own marks
        // before a blocked `](`.
        if (!raw.startsWith('[')) {
          const next = source.slice(node.position!.end.offset);
          return next.startsWith(LABEL_END) && opensBlocked(next.slice(1))
            ? printInline({ ...node, url: node.url.replace(/\|/g, '%7C') })
            : undefined;
        }
        const { label, tail } = emitLink(node);
        if (safe === null) {
          return label;
        }
        if (safe === node.url) {
          return `[${label}${hardenTail(tail)}`;
        }
        const title = node.title ? ` ${escapeTitle(node.title)}` : '';
        return `[${label}](${escapeParsedDestination(safe)}${title})`;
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
    if (!('children' in node)) {
      return source.slice(...range);
    }
    const emitted = emitChildren(range[0], range[1], node.children);
    return node.type === 'footnoteDefinition'
      ? blockFootnoteDestination(emitted, source.slice(range[1]))
      : emitted;
  };

  return [emitChildren(0, source.length, root.children), root];
};

// GFM resolves a reference against any source printed beside it, so a
// definition only images may use is inlined into its own images and blocked.
// `null` when a definition's destination cannot be found to replace.
const blockAssetOnlyDefinitions = (
  source: string,
  root: Root
): string | null => {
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
  const first = new Map<string, Definition>();
  for (const node of nodes) {
    if (node.type === 'definition' && !first.has(node.identifier)) {
      first.set(node.identifier, node);
    }
  }
  const edits: [start: number, end: number, text: string][] = [];
  for (const node of nodes) {
    const range = offsets(node);
    if (!range) {
      continue;
    }
    if (node.type === 'imageReference') {
      const definition = first.get(node.identifier);
      const url = assetOnly(definition);
      if (url !== null) {
        const { title } = definition!;
        const { alt } = node;
        edits.push([...range, printInline({ type: 'image', url, title, alt })]);
      }
    } else if (node.type === 'definition' && assetOnly(node) !== null) {
      // Only the destination changes, onto the label's line, where a `#`
      // cannot open a heading; label and title stay as written.
      const match = DEFINITION_DESTINATION_RE.exec(source.slice(...range));
      if (!match) {
        return null;
      }
      edits.push([
        range[0] + match[1]!.length,
        range[0] + match[0].length,
        ` ${BLOCKED_HREF}`,
      ]);
    }
  }
  let blocked = source;
  for (const [start, end, text] of edits.sort(([a], [b]) => b - a)) {
    blocked = blocked.slice(0, start) + text + blocked.slice(end);
  }
  return blocked;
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
        const blocked = blockAssetOnlyDefinitions(current, root);
        if (blocked !== current) {
          if (blocked === null || exceedsParseBudget(blocked)) {
            return { markdown: inert(markdown), inert: true };
          }
          current = blocked;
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
