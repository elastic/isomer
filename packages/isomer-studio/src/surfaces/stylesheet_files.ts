/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useLayoutEffect, useMemo, useState } from 'react';

import type { StudioTheme } from '../config';
import {
  isInlineStylesheet,
  type StylesheetFileEntry,
  stylesheetFilesOf,
  stylesheetFileUrl,
} from '../model/stylesheet_files';

import { prependStylesheets } from './adopt_stylesheet';

export interface LoadedStylesheetFiles {
  /** Each entry's CSS for the theme, in order, leaving out any that failed. */
  css: readonly string[];
  /** One line per entry that failed to load. */
  problems: readonly string[];
}

const NONE: LoadedStylesheetFiles = { css: [], problems: [] };

const loadCss = async (url: string): Promise<string> => {
  const response = await fetch(new URL(url, document.baseURI));
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}.`);
  }
  return response.text();
};

/**
 * Fetches the CSS of each `stylesheetFiles` entry for `theme`. Until a new theme's has loaded, the previous theme's
 * stays, so previews keep their styles while it does.
 */
export const useStylesheetFiles = (
  stylesheetFiles: unknown,
  theme: StudioTheme
): LoadedStylesheetFiles => {
  // Keyed by content, so an equal list in a new array fetches nothing again.
  const key = JSON.stringify(stylesheetFilesOf({ stylesheetFiles }));
  const entries = useMemo(
    (): StylesheetFileEntry[] => JSON.parse(key) as StylesheetFileEntry[],
    [key]
  );
  const [loaded, setLoaded] = useState<LoadedStylesheetFiles>(NONE);

  useEffect(() => {
    if (!entries.length) {
      setLoaded(NONE);
      return;
    }
    let current = true;
    void Promise.allSettled(
      entries.map((entry, index) =>
        isInlineStylesheet(entry)
          ? Promise.resolve(entry.css)
          : loadCss(stylesheetFileUrl(index, theme))
      )
    ).then((results) => {
      if (!current) {
        return;
      }
      setLoaded({
        css: results.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : []
        ),
        problems: results.flatMap((result, index) => {
          const entry = entries[index];
          return result.status === 'rejected' &&
            entry &&
            !isInlineStylesheet(entry)
            ? [
                `stylesheetFiles[${index}] ("${entry[theme]}") did not load: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`,
              ]
            : [];
        }),
      });
    });
    return () => {
      current = false;
    };
  }, [entries, theme]);

  return loaded;
};

/** Keeps `css` before `target`'s own sheets while mounted. */
export const usePrependedStylesheets = (
  target: Document | ShadowRoot | undefined,
  css: readonly string[] | undefined
): void => {
  useLayoutEffect(() => {
    if (!target || !css?.length) {
      return undefined;
    }
    return prependStylesheets(target, css);
  }, [target, css]);
};
