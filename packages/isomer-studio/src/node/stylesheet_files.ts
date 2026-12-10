/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname } from 'node:path';

import type { StudioConfig, StudioTheme } from '../config';
import {
  isInlineStylesheet,
  type StylesheetFilePair,
  stylesheetFilesOf,
  stylesheetFilesProblems,
} from '../model/stylesheet_files';

const resolveCss = (
  require: NodeJS.Require,
  path: string,
  label: string
): string => {
  let file: string;
  try {
    file = require.resolve(path);
  } catch {
    throw new Error(`${label} ("${path}") does not resolve from the config.`);
  }
  if (extname(file) !== '.css') {
    throw new Error(
      `${label} ("${path}") resolves to ${file}, not a .css file.`
    );
  }
  return file;
};

/**
 * The files a config's `stylesheetFiles` name, resolved from the config, by entry, with `undefined` for CSS text;
 * or an error naming the first that does not resolve to a `.css` file.
 */
export const resolveStylesheetFiles = (
  config: Pick<StudioConfig, 'stylesheetFiles'>,
  configPath: string
): (StylesheetFilePair | undefined)[] => {
  const [problem] = stylesheetFilesProblems(config.stylesheetFiles);
  if (problem) {
    throw new Error(problem);
  }
  const entries = stylesheetFilesOf(config);
  if (entries.every(isInlineStylesheet)) {
    return entries.map(() => undefined);
  }
  const require = createRequire(configPath);
  return entries.map((entry, index) => {
    if (isInlineStylesheet(entry)) {
      return undefined;
    }
    const label = `stylesheetFiles[${index}]`;
    return {
      light: resolveCss(require, entry.light, label),
      dark: resolveCss(require, entry.dark, label),
    };
  });
};

/** {@link readStylesheetFiles} read now, for a run whose files cannot change while it draws, such as `build` or `check`. */
export const readStylesheetFilesOnce = (
  config: Pick<StudioConfig, 'stylesheetFiles'>,
  configPath: string
): (() => Record<StudioTheme, string>) => {
  const css = readStylesheetFiles(config, configPath);
  return () => css;
};

/** Each color mode's CSS from a config's `stylesheetFiles`, its files read and its CSS text, in order. */
export const readStylesheetFiles = (
  config: Pick<StudioConfig, 'stylesheetFiles'>,
  configPath: string
): Record<StudioTheme, string> => {
  const files = resolveStylesheetFiles(config, configPath);
  const entries = stylesheetFilesOf(config);
  const cssFor = (theme: StudioTheme) =>
    entries
      .map((entry, index) => {
        const file = files[index];
        if (file) {
          return readFileSync(file[theme], 'utf8');
        }
        return isInlineStylesheet(entry) ? entry.css : '';
      })
      .join('\n');
  return { light: cssFor('light'), dark: cssFor('dark') };
};
