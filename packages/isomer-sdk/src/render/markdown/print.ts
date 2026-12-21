/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Nodes, RootContent } from 'mdast';
import type { Options } from 'mdast-util-to-markdown';

import { gfmToMarkdown, toMarkdown } from './parsers';

/** Shared by `serializeMarkdown` and {@link printParsed}. */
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
  extensions: [gfmToMarkdown({ tablePipeAlign: false })],
};

/** Parsed mdast blocks as GFM, unsanitized. */
export const printParsed = (nodes: readonly unknown[]): string =>
  toMarkdown(
    { type: 'root', children: nodes as RootContent[] },
    PRINT_OPTIONS
  ).replace(/\n$/, '');

/** One mdast node as GFM, unsanitized. */
export const printInline = (node: unknown): string =>
  toMarkdown(node as Nodes, PRINT_OPTIONS).replace(/\n$/, '');
