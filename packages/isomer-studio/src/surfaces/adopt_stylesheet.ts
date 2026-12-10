/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StyledRenderContext } from '@elastic/isomer-sdk';

import type { StudioConfig, StudioTheme } from '../config';

const sheetsByDocument = new WeakMap<Document, Map<string, CSSStyleSheet>>();

const sheetConstructor = (
  root: ShadowRoot
): typeof CSSStyleSheet | undefined => {
  const Sheet = root.ownerDocument.defaultView?.CSSStyleSheet;
  if (
    typeof Sheet !== 'function' ||
    typeof Sheet.prototype.replaceSync !== 'function' ||
    !Array.isArray(root.adoptedStyleSheets)
  ) {
    return undefined;
  }
  return Sheet;
};

const appendStyleElement = (root: ShadowRoot, css: string): void => {
  const present = [...root.querySelectorAll('style')].some(
    (style) => style.textContent === css
  );
  if (present) {
    return;
  }
  const style = root.ownerDocument.createElement('style');
  style.textContent = css;
  root.append(style);
};

const sharedSheet = (
  document: Document,
  Sheet: typeof CSSStyleSheet,
  css: string
): CSSStyleSheet => {
  let sheets = sheetsByDocument.get(document);
  if (!sheets) {
    sheets = new Map();
    sheetsByDocument.set(document, sheets);
  }
  let sheet = sheets.get(css);
  if (!sheet) {
    sheet = new Sheet();
    sheet.replaceSync(css);
    sheets.set(css, sheet);
  }
  return sheet;
};

/** Parses `css` once per document and adopts that sheet onto `root`. */
export const adoptStylesheet = (root: ShadowRoot, css: string): void => {
  const Sheet = sheetConstructor(root);
  if (!Sheet) {
    appendStyleElement(root, css);
    return;
  }
  const sheet = sharedSheet(root.ownerDocument, Sheet, css);
  if (!root.adoptedStyleSheets.includes(sheet)) {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  }
};

/**
 * Puts each of `css` in a `style` element at the start of a shadow root or the document's `head`, ahead of every
 * sheet there, adopted ones included, so those override it; returns what takes them out again.
 */
export const prependStylesheets = (
  target: Document | ShadowRoot,
  css: readonly string[]
): (() => void) => {
  const owner = 'host' in target ? target.ownerDocument : target;
  const styles = css.map((text) => {
    const style = owner.createElement('style');
    style.textContent = text;
    return style;
  });
  ('host' in target ? target : owner.head).prepend(...styles);
  return () => styles.forEach((style) => style.remove());
};

/** Builds the React preview's render context for a shadow root and the color mode. */
export type CreateReactContext = (
  root: ShadowRoot,
  options: { theme: StudioTheme }
) => StyledRenderContext;

/**
 * The React preview's context: the config's `createReactContext`, or else the
 * runtime's live context for the shadow root, with `stylesheet` adopted first.
 * A stylesheet alone gets an empty context; nothing at all gets `undefined`.
 */
export const reactContextOf = (
  {
    createReactContext,
    stylesheet,
  }: Pick<StudioConfig, 'createReactContext' | 'stylesheet'>,
  createLiveRenderContext?: (root: ShadowRoot) => StyledRenderContext
): CreateReactContext | undefined => {
  const create: CreateReactContext | undefined =
    createReactContext ?? createLiveRenderContext;
  if (!stylesheet) {
    return create;
  }
  let css: string | undefined;
  return (root, options) => {
    css ??= stylesheet();
    adoptStylesheet(root, css);
    return create?.(root, options) ?? {};
  };
};
