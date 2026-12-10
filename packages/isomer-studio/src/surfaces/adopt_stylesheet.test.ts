/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  adoptStylesheet,
  prependStylesheets,
  reactContextOf,
} from './adopt_stylesheet';

const LIGHT = { theme: 'light' } as const;

const shadow = (): ShadowRoot => {
  const host = document.createElement('div');
  document.body.append(host);
  return host.attachShadow({ mode: 'open' });
};

/** Gives jsdom constructable sheets, which it lacks, for the length of `run`. */
const withConstructableSheets = (
  run: (install: (target: Document | ShadowRoot) => void) => void,
  parsed: string[] = []
) => {
  class Sheet {
    css = '';
    replaceSync(css: string) {
      this.css = css;
      parsed.push(css);
    }
  }
  const view = document.defaultView;
  if (!view) {
    throw new Error('jsdom has no window.');
  }
  const original = view.CSSStyleSheet;
  view.CSSStyleSheet = Sheet as unknown as typeof CSSStyleSheet;
  const installed: (Document | ShadowRoot)[] = [];
  const install = (target: Document | ShadowRoot) => {
    let sheets: CSSStyleSheet[] = [];
    Object.defineProperty(target, 'adoptedStyleSheets', {
      configurable: true,
      get: () => sheets,
      set: (next: CSSStyleSheet[]) => {
        sheets = next;
      },
    });
    installed.push(target);
  };
  try {
    run(install);
  } finally {
    view.CSSStyleSheet = original;
    installed.forEach((target) => {
      Reflect.deleteProperty(target, 'adoptedStyleSheets');
    });
  }
};

const cssOf = (target: Document | ShadowRoot): string[] =>
  target.adoptedStyleSheets.map(
    (sheet) => (sheet as unknown as { css: string }).css
  );

describe('adoptStylesheet', () => {
  it('appends a style element when constructable stylesheets are unavailable', () => {
    const root = shadow();
    adoptStylesheet(root, '.a { color: blue }');
    adoptStylesheet(root, '.a { color: blue }');
    const styles = root.querySelectorAll('style');
    expect(styles).toHaveLength(1);
    expect(styles[0]?.textContent).toBe('.a { color: blue }');
  });

  it('parses one stylesheet per document and adopts it onto every shadow root', () => {
    const parsed: string[] = [];
    withConstructableSheets((install) => {
      const first = shadow();
      const second = shadow();
      install(first);
      install(second);
      const css = '.shared { color: red }';
      adoptStylesheet(first, css);
      adoptStylesheet(second, css);
      adoptStylesheet(first, css);
      adoptStylesheet(first, '.other { color: green }');

      expect(parsed).toEqual([css, '.other { color: green }']);
      const [shared] = first.adoptedStyleSheets;
      expect(shared).toBeDefined();
      expect(second.adoptedStyleSheets[0]).toBe(shared);
      expect(first.adoptedStyleSheets).toHaveLength(2);
    }, parsed);
  });
});

describe('prependStylesheets', () => {
  it('leaves adopted sheets after its own, so they override it', () => {
    withConstructableSheets((install) => {
      const root = shadow();
      install(root);
      adoptStylesheet(root, '.pack {}');
      const remove = prependStylesheets(root, ['.library {}']);
      expect(cssOf(root)).toEqual(['.pack {}']);
      expect(root.firstChild?.textContent).toBe('.library {}');
      remove();
      expect(root.querySelector('style')).toBeNull();
    });
  });

  it("puts style elements ahead of a root's and the page's own, and removes only them", () => {
    const root = shadow();
    adoptStylesheet(root, '.pack {}');
    const removeFromRoot = prependStylesheets(root, ['.library {}']);
    const removeFromPage = prependStylesheets(document, ['.tooltip {}']);
    expect(
      [...root.querySelectorAll('style')].map(({ textContent }) => textContent)
    ).toEqual(['.library {}', '.pack {}']);
    expect(document.head.firstElementChild?.textContent).toBe('.tooltip {}');
    removeFromRoot();
    removeFromPage();
    expect(
      [...root.querySelectorAll('style')].map(({ textContent }) => textContent)
    ).toEqual(['.pack {}']);
    expect(
      [...document.head.querySelectorAll('style')].some(
        ({ textContent }) => textContent === '.tooltip {}'
      )
    ).toBe(false);
  });
});

describe('reactContextOf', () => {
  it('adopts the stylesheet, built once, before the config builds its context', () => {
    const stylesheet = vi.fn(() => '.b { color: red }');
    const createReactContext = (root: ShadowRoot) => {
      const adopted = root.querySelector('style')?.textContent ?? '';
      return { resolveClassName: () => adopted };
    };
    const create = reactContextOf({ stylesheet, createReactContext });
    expect(create?.(shadow(), LIGHT).resolveClassName?.()).toBe(
      '.b { color: red }'
    );
    create?.(shadow(), { theme: 'dark' });
    expect(stylesheet).toHaveBeenCalledTimes(1);
  });

  it("hands the config's context the color mode", () => {
    const createReactContext = vi.fn(() => ({}));
    const root = shadow();
    reactContextOf({ stylesheet: () => '', createReactContext })?.(root, {
      theme: 'dark',
    });
    expect(createReactContext).toHaveBeenCalledWith(root, { theme: 'dark' });
  });

  it('gives a stylesheet alone an empty context, and leaves a config without one as it is', () => {
    expect(reactContextOf({ stylesheet: () => '' })?.(shadow(), LIGHT)).toEqual(
      {}
    );
    const createReactContext = () => ({});
    expect(reactContextOf({ createReactContext })).toBe(createReactContext);
    expect(reactContextOf({})).toBeUndefined();
  });

  it("falls back to the runtime's live context, which the config's own context overrides", () => {
    const live = () => ({ resolveClassName: () => 'live' });
    const own = () => ({ resolveClassName: () => 'own' });
    const root = shadow();

    expect(reactContextOf({}, live)).toBe(live);
    expect(
      reactContextOf({ stylesheet: () => '' }, live)?.(
        root,
        LIGHT
      ).resolveClassName?.()
    ).toBe('live');
    expect(
      reactContextOf({ createReactContext: own }, live)?.(
        root,
        LIGHT
      ).resolveClassName?.()
    ).toBe('own');
  });
});
