/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, renderHook, screen, waitFor } from '@testing-library/react';

import type { StudioTheme } from '../config';
import { runtime } from '../fixtures/studio_harness';
import { IsomerStudio } from '../studio';

import {
  usePrependedStylesheets,
  useStylesheetFiles,
} from './stylesheet_files';

vi.mock('../dev/monaco_editor', async () =>
  (await import('../fixtures/studio_mocks')).mockMonacoEditor()
);

const SERVED: Readonly<Record<string, string>> = {
  'stylesheets/0-light.css': '.library-light {}',
  'stylesheets/0-dark.css': '.library-dark {}',
  'stylesheets/1-light.css': '.preview {}',
  'stylesheets/1-dark.css': '.preview {}',
};

const FILES = [
  { light: 'lib/light.css', dark: 'lib/dark.css' },
  './preview.css',
];

let requested: string[];

beforeEach(() => {
  requested = [];
  vi.stubGlobal('fetch', (url: URL) => {
    const path = url.pathname.slice(1);
    requested.push(path);
    const css = SERVED[path];
    return Promise.resolve(
      new Response(css ?? 'Not found', { status: css ? 200 : 404 })
    );
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const styleTexts = (parent: ParentNode) =>
  [...parent.querySelectorAll('style')].map(({ textContent }) => textContent);

describe('useStylesheetFiles', () => {
  it("fetches each entry's CSS for the color mode, and keeps the last until the next has loaded", async () => {
    const { result, rerender } = renderHook(
      ({ theme }: { theme: StudioTheme }) => useStylesheetFiles(FILES, theme),
      { initialProps: { theme: 'light' } }
    );
    expect(result.current.css).toEqual([]);
    await waitFor(() =>
      expect(result.current.css).toEqual(['.library-light {}', '.preview {}'])
    );

    rerender({ theme: 'dark' });
    expect(result.current.css).toEqual(['.library-light {}', '.preview {}']);
    await waitFor(() =>
      expect(result.current.css).toEqual(['.library-dark {}', '.preview {}'])
    );
    expect(requested).toEqual([
      'stylesheets/0-light.css',
      'stylesheets/1-light.css',
      'stylesheets/0-dark.css',
      'stylesheets/1-dark.css',
    ]);
  });

  it('names an entry that fails to load and keeps the rest', async () => {
    const { result } = renderHook(() =>
      useStylesheetFiles([...FILES, './gone.css'], 'light')
    );
    await waitFor(() =>
      expect(result.current.problems).toEqual([
        'stylesheetFiles[2] ("./gone.css") did not load: stylesheets/2-light.css answered 404.',
      ])
    );
    expect(result.current.css).toEqual(['.library-light {}', '.preview {}']);
  });

  it('takes CSS text as it is, fetching nothing for it', async () => {
    const { result } = renderHook(() =>
      useStylesheetFiles([{ css: '.rules {}' }, './preview.css'], 'light')
    );
    await waitFor(() =>
      expect(result.current.css).toEqual(['.rules {}', '.preview {}'])
    );
    expect(requested).toEqual(['stylesheets/1-light.css']);
  });

  it('fetches nothing for an invalid list', () => {
    const { result } = renderHook(() =>
      useStylesheetFiles(['./a.css', 3], 'light')
    );
    expect(result.current).toEqual({ css: [], problems: [] });
    expect(requested).toEqual([]);
  });
});

describe('usePrependedStylesheets', () => {
  it('swaps the CSS it put in, and takes it out on unmount', () => {
    const root = document.createElement('div').attachShadow({ mode: 'open' });
    const own = document.createElement('style');
    own.textContent = '.pack {}';
    root.append(own);
    const { rerender, unmount } = renderHook(
      ({ css }: { css: readonly string[] }) =>
        usePrependedStylesheets(root, css),
      { initialProps: { css: ['.light {}'] } }
    );
    expect(styleTexts(root)).toEqual(['.light {}', '.pack {}']);
    rerender({ css: ['.dark {}'] });
    expect(styleTexts(root)).toEqual(['.dark {}', '.pack {}']);
    unmount();
    expect(styleTexts(root)).toEqual(['.pack {}']);
  });
});

describe('stylesheetFiles in the Studio', () => {
  beforeEach(() => {
    window.location.hash = '#/docs/gallery';
  });

  it('styles each React preview and the page with the files, ahead of the config stylesheet', async () => {
    render(
      <IsomerStudio
        {...{ runtime }}
        stylesheet={() => '.pack {}'}
        stylesheetFiles={FILES}
      />
    );
    const [preview] = await screen.findAllByTitle('React preview');
    await waitFor(() =>
      expect(styleTexts(preview!.shadowRoot!)).toEqual([
        '.library-light {}',
        '.preview {}',
        '.pack {}',
      ])
    );
    expect(styleTexts(document.head)).toEqual(
      expect.arrayContaining(['.library-light {}', '.preview {}'])
    );
  });

  it('styles the HTML that stands in for a React preview without a context', async () => {
    render(<IsomerStudio {...{ runtime }} stylesheetFiles={FILES} />);
    const [fallback] = await screen.findAllByTitle(
      'HTML (no React context) preview'
    );
    await waitFor(() =>
      expect(fallback?.getAttribute('srcdoc')).toContain(
        '<style>.library-light {}</style><style>.preview {}</style>'
      )
    );
  });

  it('reports a file that did not load with the config problems', async () => {
    render(
      <IsomerStudio
        {...{ runtime }}
        stylesheetFiles={[...FILES, './gone.css']}
      />
    );
    expect(
      await screen.findByText(
        'stylesheetFiles[2] ("./gone.css") did not load: stylesheets/2-light.css answered 404.'
      )
    ).toBeInTheDocument();
  });
});
