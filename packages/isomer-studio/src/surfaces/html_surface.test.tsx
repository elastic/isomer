/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';

import {
  FakeResizeObserver,
  getter,
  setUpPreviewHarness,
} from '../fixtures/preview_harness';

import { HtmlSurface, ShadowHtmlSurface, styleElements } from './html_surface';
import { ShadowRootHost } from './shadow_root';

setUpPreviewHarness();

describe('styleElements', () => {
  it('keeps the casing of what it escapes', () => {
    const doc = new DOMParser().parseFromString(
      `<head>${styleElements(['.a::before { content: "</StyleGuide>"; }'])}</head>`,
      'text/html'
    );
    expect(doc.querySelector('style')?.textContent).toBe(
      '.a::before { content: "<\\/StyleGuide>"; }'
    );
  });

  it('keeps a stylesheet whole when its CSS holds a closing style tag', () => {
    const doc = new DOMParser().parseFromString(
      `<head>${styleElements([".a::before { content: '</style>'; }", '.b {}'])}</head>`,
      'text/html'
    );
    expect(
      [...doc.querySelectorAll('style')].map(({ textContent }) => textContent)
    ).toEqual([".a::before { content: '<\\/style>'; }", '.b {}']);
  });
});

describe('HtmlSurface', () => {
  it('renders HTML in a shadow root, runs only explicit enhancements, and replaces enhanced content', () => {
    const html =
      '<style>.isomer { color: red; }</style><section class="isomer"><p>Preview</p><script>window.unrequestedScript = true;</script></section>';
    const { rerender } = render(
      <ShadowHtmlSurface html={html} title="Shadow HTML" />
    );
    const host = screen.getByTitle('Shadow HTML');
    expect(host.shadowRoot?.querySelector('style')).not.toBeNull();
    expect(host.shadowRoot?.querySelector('p')?.textContent).toBe('Preview');
    expect(document.querySelector('iframe')).toBeNull();
    expect(window).not.toHaveProperty('unrequestedScript');
    rerender(
      <ShadowHtmlSurface
        html={html}
        title="Shadow HTML"
        enhancementScript="root.setAttribute('data-enhanced', 'true'); root.appendChild(document.createElement('button'));"
      />
    );
    expect(host.shadowRoot?.querySelector('.isomer')).toHaveAttribute(
      'data-enhanced',
      'true'
    );
    expect(host.shadowRoot?.querySelector('button')).not.toBeNull();
    rerender(<ShadowHtmlSurface html={html} title="Shadow HTML" />);
    expect(host.shadowRoot?.querySelector('button')).toBeNull();
    expect(host.shadowRoot?.querySelector('.isomer')).not.toHaveAttribute(
      'data-enhanced'
    );
  });

  it('opens previewed links in a new tab without navigating Studio', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(
      <ShadowHtmlSurface
        html={
          '<a href="https://example.com/docs">Docs</a><a href="#top">Top</a><form><button>Go</button></form>'
        }
        title="Shadow HTML"
      />
    );
    const root = screen.getByTitle('Shadow HTML').shadowRoot;
    const [docs, top] = root?.querySelectorAll('a') ?? [];
    const button = root?.querySelector('button');
    if (!docs || !top || !button) {
      throw new Error('No preview controls.');
    }

    expect(fireEvent.click(docs)).toBe(false);
    expect(open).toHaveBeenCalledWith(
      'https://example.com/docs',
      '_blank',
      'noopener,noreferrer'
    );
    expect(fireEvent.click(top)).toBe(false);
    expect(fireEvent.submit(button.form!)).toBe(false);
    expect(open).toHaveBeenCalledOnce();
  });

  it('lets a React preview handler cancel a link before the navigation guard runs', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const seen: boolean[] = [];
    render(
      <ShadowRootHost title="React preview">
        {() => (
          <>
            <a
              href="https://example.com/step"
              onClick={(event) => {
                seen.push(event.defaultPrevented);
                event.preventDefault();
              }}>
              Next step
            </a>
            <a href="https://example.com/docs">Docs</a>
          </>
        )}
      </ShadowRootHost>
    );
    const [step, docs] =
      screen.getByTitle('React preview').shadowRoot?.querySelectorAll('a') ??
      [];
    if (!step || !docs) {
      throw new Error('No preview links.');
    }

    expect(fireEvent.click(step)).toBe(false);
    expect(seen).toEqual([false]);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(docs);
    expect(open).toHaveBeenCalledOnce();
  });

  it('surfaces enhancement errors and recovers on the next render', () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <ShadowHtmlSurface
        html={'<section class="isomer"></section>'}
        title="Shadow HTML"
        enhancementScript="throw new Error('Pack failed.');"
      />
    );
    expect(screen.getByText('HTML enhancements failed')).toBeInTheDocument();
    expect(screen.getByText('Pack failed.')).toBeInTheDocument();
    rerender(<ShadowHtmlSurface html="<p>Fixed</p>" title="Shadow HTML" />);
    expect(screen.queryByText('Pack failed.')).toBeNull();
    expect(
      screen.getByTitle('Shadow HTML').shadowRoot?.querySelector('p')
        ?.textContent
    ).toBe('Fixed');
  });

  // The frame's document has its own realm, so its layout is stubbed per element.
  const loadDocument = (frame: HTMLIFrameElement, documentWidth: number) => {
    const { documentElement } = frame.contentDocument ?? {};
    if (!documentElement) {
      throw new Error('No frame document.');
    }
    Object.defineProperty(documentElement, 'scrollWidth', {
      configurable: true,
      get: () => Math.max(documentWidth, frame.clientWidth),
    });
    fireEvent.load(frame);
  };

  it('measures each new document from the container width', () => {
    getter('clientWidth', (element) =>
      Math.max(
        800,
        element instanceof HTMLElement
          ? parseFloat(element.style.width) ||
              parseFloat(element.style.minWidth) ||
              0
          : 0
      )
    );

    const { rerender } = render(
      <HtmlSurface html="<div>wide</div>" title="Preview" />
    );
    const frame = screen.getByTitle<HTMLIFrameElement>('Preview');
    loadDocument(frame, 1920);
    expect(frame.clientWidth).toBe(1920);

    rerender(<HtmlSurface html="<p>fluid</p>" title="Preview" />);
    loadDocument(frame, 400);

    expect(frame.clientWidth).toBe(800);
  });

  it('remeasures a widened frame when its container grows', () => {
    let containerWidth = 800;
    getter('clientWidth', (element) =>
      Math.max(
        containerWidth,
        element instanceof HTMLElement
          ? parseFloat(element.style.width) || 0
          : 0
      )
    );

    render(<HtmlSurface html="<div>min-width 1200</div>" title="Preview" />);
    const frame = screen.getByTitle<HTMLIFrameElement>('Preview');
    loadDocument(frame, 1200);
    expect(frame.style.width).toBe('1200px');

    const { parentElement } = frame;
    if (!parentElement) {
      throw new Error('No container.');
    }
    containerWidth = 1600;
    act(() => {
      FakeResizeObserver.resize(parentElement);
    });

    expect(frame.style.width).toBe('');
    expect(frame.clientWidth).toBe(1600);
  });

  it('keeps each framed document from adding a main landmark or a top-level heading', () => {
    const { rerender } = render(
      <HtmlSurface html="<main><h1>First</h1></main>" title="Preview" />
    );
    const frame = screen.getByTitle<HTMLIFrameElement>('Preview');
    const framed = frame.contentDocument;
    if (!framed) {
      throw new Error('No frame document.');
    }
    framed.body.innerHTML = '<main><h1>First</h1></main>';
    loadDocument(frame, 400);
    expect(framed.querySelector('main')).toHaveAttribute('role', 'generic');
    expect(framed.querySelector('h1')).toHaveAttribute('aria-level', '2');

    rerender(
      <HtmlSurface
        html='<div role="main"><h1 aria-level="1">Second</h1></div>'
        title="Preview"
      />
    );
    framed.body.innerHTML =
      '<div role="main"><h1 aria-level="1">Second</h1></div>';
    loadDocument(frame, 400);
    expect(framed.querySelector('div')).toHaveAttribute('role', 'generic');
    expect(framed.querySelector('h1')).toHaveAttribute('aria-level', '2');
  });

  it("forwards keys from the frame's document to the page, but not keys typed into its fields", () => {
    render(<HtmlSurface html="<p>keys</p>" title="Preview" />);
    const frame = screen.getByTitle<HTMLIFrameElement>('Preview');
    loadDocument(frame, 400);
    const framed = frame.contentDocument;
    if (!framed) {
      throw new Error('No frame document.');
    }
    framed.body.innerHTML =
      '<p>text</p><input><div contenteditable><span>rich</span></div>';
    const seen: string[] = [];
    const onKeyDown = (event: KeyboardEvent) => {
      seen.push(event.key);
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    const press = (target: Element, key: string) => {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };

    try {
      expect(press(framed.querySelector('p')!, 'ArrowRight')).toBe(true);
      expect(press(framed.querySelector('input')!, 'ArrowLeft')).toBe(false);
      expect(press(framed.querySelector('span')!, 'Home')).toBe(false);
      expect(seen).toEqual(['ArrowRight']);
    } finally {
      window.removeEventListener('keydown', onKeyDown);
    }
  });
});
