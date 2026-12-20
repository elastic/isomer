/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StudioTheme } from '../config';

import { isRecord } from './is_record';

/** A `stylesheetFiles` entry with a module path for each color mode. */
export type StylesheetFilePair = Readonly<Record<StudioTheme, string>>;

/** A `stylesheetFiles` entry, normalized: a path for each color mode, or CSS text. */
export type StylesheetFileEntry = StylesheetFilePair | { readonly css: string };

export const isInlineStylesheet = (
  entry: StylesheetFileEntry
): entry is { readonly css: string } => 'css' in entry;

const isPath = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

const entryOf = (entry: unknown): StylesheetFileEntry | undefined => {
  if (isPath(entry)) {
    return { light: entry, dark: entry };
  }
  if (!isRecord(entry)) {
    return undefined;
  }
  const { light, dark, css } = entry;
  if (typeof css === 'string') {
    return { css };
  }
  return isPath(light) && isPath(dark) ? { light, dark } : undefined;
};

/** What is wrong with a config's `stylesheetFiles`, one line per problem. Runs in Node and the browser. */
export const stylesheetFilesProblems = (files: unknown): string[] => {
  if (files === undefined) {
    return [];
  }
  if (!Array.isArray(files)) {
    return [
      'stylesheetFiles must be an array of module paths, { light, dark } module paths, or { css }.',
    ];
  }
  return files.flatMap((entry: unknown, index) =>
    entryOf(entry)
      ? []
      : [
          `stylesheetFiles[${index}] must be a module path, { light, dark } module paths, or { css }.`,
        ]
  );
};

/** Each `stylesheetFiles` entry, in order, so an entry's index is its URL's; none when any entry is invalid. */
export const stylesheetFilesOf = ({
  stylesheetFiles,
}: {
  stylesheetFiles?: unknown;
}): StylesheetFileEntry[] => {
  if (!Array.isArray(stylesheetFiles)) {
    return [];
  }
  const entries = stylesheetFiles.map(entryOf);
  return entries.every((entry) => entry !== undefined) ? entries : [];
};

/** Where `dev` serves, and a static build writes, a file entry's CSS for `theme`, relative to the Studio page. */
export const stylesheetFileUrl = (index: number, theme: StudioTheme): string =>
  `stylesheets/${index}-${theme}.css`;

const FILE_URL = /^stylesheets\/(0|[1-9]\d*)-(light|dark)\.css$/;

/** The entry and theme a {@link stylesheetFileUrl} names, or `undefined`. */
export const parseStylesheetFileUrl = (
  url: string
): { index: number; theme: StudioTheme } | undefined => {
  const [, index, theme] = FILE_URL.exec(url) ?? [];
  return index !== undefined && (theme === 'light' || theme === 'dark')
    ? { index: Number(index), theme }
    : undefined;
};
