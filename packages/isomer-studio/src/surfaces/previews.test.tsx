/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import type {
  ChildNodeWalker,
  Composition,
  ValidationResult,
} from '@elastic/isomer-sdk';
import { someBodyNode } from '@elastic/isomer-sdk';
import { css } from '@emotion/react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

import type { StudioRuntime } from '../config';
import type { StudioContextValue } from '../studio_context';
import { StudioContextProvider } from '../studio_context';
import type { RasterizePng } from '../types';

import { HtmlSurface, ShadowHtmlSurface, styleElements } from './html_surface';
import { PngSurface } from './png_surface';
import { ReactSurface } from './react_surface';
import { ScaledPreview } from './scaled_preview';
import { ShadowRootHost } from './shadow_root';
import { SurfaceBoard } from './surface_board';
import { SurfacePreview } from './surface_preview';
import { MarkdownSurface } from './text_surfaces';

class FakeResizeObserver {
  static readonly instances = new Set<FakeResizeObserver>();
  readonly targets = new Set<Element>();

  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.add(this);
  }

  observe(target: Element) {
    this.targets.add(target);
  }

  unobserve(target: Element) {
    this.targets.delete(target);
  }

  disconnect() {
    this.targets.clear();
    FakeResizeObserver.instances.delete(this);
  }

  /** Reports a box size change on `target` to whichever observers watch it. */
  static resize(target: Element) {
    act(() => {
      FakeResizeObserver.instances.forEach((observer) => {
        if (observer.targets.has(target)) {
          observer.callback([], observer);
        }
      });
    });
  }
}

const getter = <K extends 'clientWidth' | 'scrollWidth' | 'scrollHeight'>(
  key: K,
  get: (element: Element) => number
) =>
  vi.spyOn(Element.prototype, key, 'get').mockImplementation(function (
    this: Element
  ) {
    return get(this);
  });

const composition = (title: string): Composition => ({
  type: 'view',
  body: [{ type: title }],
});

const noWarnings: ValidationResult = { valid: true, errors: [], warnings: [] };

const htmlRender = vi.fn((_composition: Composition) => ({
  html: '<p>Hi</p>',
}));

const snapshotRender = vi.fn(() => ({
  html: '<div>frame</div>',
  css: '',
  width: 1920,
  height: 1080,
  warnings: [{ path: 'body[0]', message: 'No height estimate.' }],
}));

// The previews read only these renderers and `rasterizePng` from the Studio.
const studio = (rasterizePng?: RasterizePng) =>
  ({
    runtime: {
      primitives: [],
      packs: [],
      enhancements: [],
      surfaces: {
        html: { render: htmlRender },
        snapshot: { render: snapshotRender },
      },
    } as unknown as StudioRuntime,
    rasterizePng,
  }) as unknown as StudioContextValue;

const withStudio =
  (value: StudioContextValue) =>
  ({ children }: { children: ReactNode }) => (
    <StudioContextProvider {...{ value }}>{children}</StudioContextProvider>
  );

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeResizeObserver.instances.clear();
  htmlRender.mockClear();
});

/**
 * The last value of `property` the element's own emotion classes declare.
 * jsdom computes no `aspect-ratio` and drops `safe center`, so this reads the
 * injected rules instead.
 */
const declaredOf = (element: Element, property: string) =>
  [...document.querySelectorAll('style')]
    .flatMap(({ sheet }) => [...(sheet?.cssRules ?? [])])
    .filter(
      (rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule &&
        element.classList.contains(rule.selectorText.replace(/^\./, ''))
    )
    .flatMap(({ cssText }) => [
      ...cssText.matchAll(
        new RegExp(`(?:^|[;{\\s])${property}:\\s*([^;}]+?)\\s*(?:;|})`, 'g')
      ),
    ])
    .map(([, value]) => value)
    .at(-1);

describe('SurfacePreview', () => {
  const htmlWidths = () =>
    (htmlRender.mock.calls as unknown[][]).map(
      ([, options]) => (options as { width?: number } | undefined)?.width
    );
  const resizeAll = () =>
    FakeResizeObserver.instances.forEach((observer) =>
      observer.targets.forEach((target) => FakeResizeObserver.resize(target))
    );

  it('lays the HTML out at the width its preview has, and again when that changes, adding nothing to the card', () => {
    let available = 752;
    getter('clientWidth', () => available);
    getter('scrollWidth', () => 400);
    const { container } = render(
      <SurfacePreview
        surface="html"
        composition={composition('callout')}
        validation={noWarnings}
        view="render"
        frameCss={css`
          padding: 24px;
        `}
      />,
      { wrapper: withStudio(studio()) }
    );
    expect(htmlWidths().at(-1)).toBe(752);
    // The frame holds the preview alone, so centering in the card is untouched.
    expect(
      container.querySelector('[data-test-subj="surfaceFrame"]')
        ?.childElementCount
    ).toBe(1);

    available = 600;
    resizeAll();
    expect(htmlWidths().at(-1)).toBe(600);
  });

  it('keeps following the width after its frame comes and goes, as picking one output or several does', () => {
    let available = 752;
    getter('clientWidth', () => available);
    getter('scrollWidth', () => 400);
    const props = {
      surface: 'html' as const,
      composition: composition('callout'),
      validation: noWarnings,
      view: 'render' as const,
    };
    const { rerender } = render(
      <SurfacePreview
        {...props}
        frameCss={css`
          padding: 24px;
        `}
      />,
      { wrapper: withStudio(studio()) }
    );
    rerender(<SurfacePreview {...props} />);
    available = 640;
    resizeAll();
    expect(htmlWidths().at(-1)).toBe(640);
  });

  it('lays the HTML out wider at a fixed zoom below 1', () => {
    getter('clientWidth', () => 752);
    getter('scrollWidth', () => 400);
    render(
      <SurfacePreview
        surface="html"
        composition={composition('callout')}
        validation={noWarnings}
        view="render"
        zoom={0.5}
      />,
      { wrapper: withStudio(studio()) }
    );
    expect(htmlWidths().at(-1)).toBe(1504);
  });
});

describe('ScaledPreview', () => {
  it('keeps the grid and shadow unscaled across fit and fixed zoom levels', () => {
    getter('clientWidth', () => 800);
    getter('scrollWidth', () => 1920);
    getter('scrollHeight', () => 1080);

    const content = <div>Slide</div>;
    const { container, rerender } = render(
      <ScaledPreview>{content}</ScaledPreview>
    );
    const outer = container.firstElementChild;
    const bounds = outer?.firstElementChild;
    const scaled = bounds?.firstElementChild;
    if (!outer || !bounds || !scaled) {
      throw new Error('No preview boxes.');
    }
    const grid = declaredOf(outer, 'background-image');
    const spacing = declaredOf(outer, 'background-size');
    const shadow = declaredOf(bounds, 'box-shadow');
    expect(grid).toContain('radial-gradient(');
    expect(spacing).toMatch(/^16px 16px,/);
    expect(shadow).toContain('12px');

    for (const zoom of ['fit', 0.5, 1, 2, 'fit'] as const) {
      rerender(<ScaledPreview {...{ zoom }}>{content}</ScaledPreview>);
      expect(scaled).toHaveStyle({
        transform: `scale(${zoom === 'fit' ? 800 / 1920 : zoom})`,
      });
      expect(declaredOf(outer, 'background-image')).toBe(grid);
      expect(declaredOf(outer, 'background-size')).toBe(spacing);
      expect(declaredOf(bounds, 'box-shadow')).toBe(shadow);
      expect(declaredOf(outer, 'transform')).toBeUndefined();
      expect(declaredOf(bounds, 'transform')).toBeUndefined();
      for (const element of [scaled, ...scaled.querySelectorAll('*')]) {
        expect(declaredOf(element, 'background-image')).toBeUndefined();
        expect(declaredOf(element, 'background-size')).toBeUndefined();
        expect(declaredOf(element, 'box-shadow')).toBeUndefined();
      }
    }
  });

  it('rescales when edited content resizes its own box', () => {
    let contentWidth = 1920;
    getter('clientWidth', () => 800);
    getter('scrollWidth', () => contentWidth);
    getter('scrollHeight', () => 1080);

    const { rerender } = render(
      <ScaledPreview>
        <div data-testid="content">Narrow</div>
      </ScaledPreview>
    );
    const contentBox = screen.getByTestId('content').parentElement;
    const layoutBox = contentBox?.parentElement;
    if (!contentBox || !layoutBox) {
      throw new Error('No content box.');
    }
    expect(layoutBox).toHaveStyle({ transform: `scale(${800 / 1920})` });

    contentWidth = 3200;
    rerender(
      <ScaledPreview>
        <div data-testid="content">Wider</div>
      </ScaledPreview>
    );
    FakeResizeObserver.resize(contentBox);

    expect(layoutBox).toHaveStyle({ transform: 'scale(0.25)' });
  });

  it('never scrolls sideways at fit, and scrolls at a fixed zoom', () => {
    getter('clientWidth', () => 800);
    getter('scrollWidth', () => 1920);
    getter('scrollHeight', () => 1080);
    const outerOf = () => {
      const outer =
        screen.getByTestId('content').parentElement?.parentElement
          ?.parentElement?.parentElement;
      if (!outer) {
        throw new Error('No outer box.');
      }
      return outer;
    };

    const { rerender } = render(
      <ScaledPreview>
        <div data-testid="content">Slide</div>
      </ScaledPreview>
    );
    expect(outerOf()).toHaveStyle({ overflowX: 'clip' });

    rerender(
      <ScaledPreview zoom={1}>
        <div data-testid="content">Slide</div>
      </ScaledPreview>
    );
    expect(outerOf()).toHaveStyle({ overflowX: 'auto' });
  });
});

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

describe('MarkdownSurface', () => {
  it('demotes a top-level heading, including one from new Markdown', async () => {
    const { container, rerender } = render(
      <MarkdownSurface markdown={'# First\n\n## Second'} />
    );
    const title = () => container.querySelector('h1');
    expect(title()).toHaveAttribute('aria-level', '2');
    expect(container.querySelector('h2')).not.toHaveAttribute('aria-level');

    rerender(<MarkdownSurface markdown={'Intro\n\n# Later'} />);
    await waitFor(() => expect(title()).toHaveTextContent('Later'));
    await waitFor(() => expect(title()).toHaveAttribute('aria-level', '2'));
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

describe('ReactSurface', () => {
  it('shows a renderer error and recovers on the next composition', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const silence = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', silence);
    onTestFinished(() => window.removeEventListener('error', silence));
    const broken = composition('broken');
    htmlRender.mockImplementation((value) => {
      if (value === broken) {
        throw new Error('Half-edited node.');
      }
      return { html: '<p>Hi</p>' };
    });
    const wrapper = withStudio(studio());

    const { rerender } = render(<ReactSurface composition={broken} />, {
      wrapper,
    });
    expect(screen.getByText('The React renderer threw')).toBeInTheDocument();
    expect(screen.getByText('Half-edited node.')).toBeInTheDocument();

    rerender(<ReactSurface composition={broken} />);
    expect(screen.getByText('The React renderer threw')).toBeInTheDocument();

    rerender(<ReactSurface composition={composition('fixed')} />);
    expect(
      screen.queryByText('The React renderer threw')
    ).not.toBeInTheDocument();
    expect(
      screen.getByTitle('HTML (no React context) preview')
    ).toBeInTheDocument();
  });

  it('passes heading and enhancements to the React surface and hands onCommit the shadow root after each commit', () => {
    const reactRender = vi.fn((value: Composition) => (
      <p>{value.body[0]?.type}</p>
    ));
    const wrapper = withStudio({
      runtime: {
        surfaces: { react: { render: reactRender } },
      } as unknown as StudioRuntime,
      createReactContext: () => ({}),
    } as unknown as StudioContextValue);
    const enhancements = ['slideBuilds'];
    const committed: string[] = [];
    const onCommit = vi.fn((root: ShadowRoot) => {
      committed.push(root.textContent ?? '');
    });

    const { rerender } = render(
      <ReactSurface
        composition={composition('first')}
        heading={false}
        {...{ enhancements, onCommit }}
      />,
      { wrapper }
    );
    expect(reactRender).toHaveBeenLastCalledWith(composition('first'), {
      wrapper: true,
      context: {},
      heading: false,
      enhancements,
    });
    const [[root]] = onCommit.mock.calls as [[ShadowRoot]];
    expect(root).toBeInstanceOf(ShadowRoot);

    rerender(
      <ReactSurface
        composition={composition('second')}
        {...{ enhancements, onCommit }}
      />
    );
    expect(onCommit).toHaveBeenLastCalledWith(root);
    expect(committed.at(0)).toBe('first');
    expect(committed.at(-1)).toBe('second');
  });

  it('passes heading and enhancements to the html fallback, which has no root for onCommit', () => {
    const onCommit = vi.fn();
    render(
      <ReactSurface
        composition={composition('plain')}
        heading={false}
        enhancements={['slideBuilds']}
        {...{ onCommit }}
      />,
      { wrapper: withStudio(studio()) }
    );
    expect(htmlRender).toHaveBeenLastCalledWith(composition('plain'), {
      scripts: 'host',
      heading: false,
      enhancements: ['slideBuilds'],
    });
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('PngSurface', () => {
  interface Call {
    composition: Composition;
    signal: AbortSignal;
    resolve: (blob: Blob) => void;
  }

  const setup = () => {
    vi.useFakeTimers();
    const calls: Call[] = [];
    const rasterizePng: RasterizePng = (value, { signal }) =>
      new Promise((resolve) => {
        calls.push({ composition: value, signal, resolve });
      });
    let urls = 0;
    const createObjectURL = vi.fn(() => `blob:${++urls}`);
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL })
    );
    return { calls, rasterizePng, createObjectURL, revokeObjectURL };
  };

  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  const settle = (call: Call | undefined) =>
    act(async () => {
      call?.resolve(new Blob(['png']));
      await Promise.resolve();
    });

  it('rasterizes only the latest composition once edits pause', async () => {
    const { calls, rasterizePng } = setup();
    const first = composition('first');
    const second = composition('second');

    const { rerender } = render(
      <PngSurface composition={first} {...{ rasterizePng }} />
    );
    await wait(100);
    rerender(<PngSurface composition={second} {...{ rasterizePng }} />);
    await wait(250);

    expect(calls.map(({ composition: value }) => value)).toEqual([second]);
  });

  it('aborts a rasterization the next edit supersedes and ignores its result', async () => {
    const { calls, rasterizePng, createObjectURL } = setup();

    const { rerender } = render(
      <PngSurface composition={composition('first')} {...{ rasterizePng }} />
    );
    await wait(250);
    rerender(
      <PngSurface composition={composition('second')} {...{ rasterizePng }} />
    );
    expect(calls[0]?.signal.aborted).toBe(true);

    await wait(250);
    await settle(calls[0]);
    expect(createObjectURL).not.toHaveBeenCalled();

    await settle(calls[1]);
    expect(screen.getByAltText('PNG preview')).toHaveAttribute('src', 'blob:1');
  });

  it('revokes each object URL once it is replaced or unmounted', async () => {
    const { calls, rasterizePng, revokeObjectURL } = setup();

    const { rerender, unmount } = render(
      <PngSurface composition={composition('first')} {...{ rasterizePng }} />
    );
    await wait(250);
    await settle(calls[0]);
    rerender(
      <PngSurface composition={composition('second')} {...{ rasterizePng }} />
    );
    await wait(250);
    await settle(calls[1]);
    expect(revokeObjectURL.mock.calls).toEqual([['blob:1']]);

    unmount();
    expect(revokeObjectURL.mock.calls).toEqual([['blob:1'], ['blob:2']]);
  });

  it('shows the image at its size in CSS pixels', async () => {
    const { calls, rasterizePng } = setup();

    render(
      <PngSurface composition={composition('first')} {...{ rasterizePng }} />
    );
    await wait(250);
    await settle(calls[0]);
    const image = screen.getByAltText('PNG preview');
    Object.defineProperty(image, 'naturalWidth', { value: 3840 });
    fireEvent.load(image);

    expect(image.style.width).toBe('1920px');
    expect(image.style.height).toBe('');
  });

  it('keeps the frame at its own aspect ratio once an image has loaded, and centers the image', async () => {
    const { calls, rasterizePng } = setup();
    const frameCss = css`
      aspect-ratio: 16 / 9;
    `;

    const { container } = render(
      <PngSurface
        composition={composition('first')}
        {...{ rasterizePng, frameCss }}
      />
    );
    const frame = container.querySelector('[data-test-subj="surfaceFrame"]');
    if (!frame) {
      throw new Error('No frame.');
    }
    expect(declaredOf(frame, 'aspect-ratio')).toBe('16/9');

    await wait(250);
    await settle(calls[0]);
    const image = screen.getByAltText('PNG preview');
    Object.defineProperty(image, 'naturalWidth', { value: 1520 });
    Object.defineProperty(image, 'naturalHeight', { value: 360 });
    fireEvent.load(image);

    expect(declaredOf(frame, 'aspect-ratio')).toBe('16/9');
    expect(image.style.width).toBe('760px');
    expect(image).toHaveStyle({ marginInline: 'auto' });
  });
});

describe('SurfaceBoard', () => {
  /** The child of `card` that holds `element`. */
  const cardChildOf = (card: HTMLElement, element: HTMLElement) => {
    let child: HTMLElement | null = element;
    while (child && child.parentElement !== card) {
      child = child.parentElement;
    }
    return child;
  };

  it('keeps diagnostics outside the clipped card frame', async () => {
    vi.useFakeTimers();
    const rasterizePng: RasterizePng = () =>
      Promise.reject(new Error('Rasterizer failed.'));

    render(
      <SurfaceBoard
        surfaces={['snapshot', 'png']}
        headingLevel={2}
        composition={composition('first')}
        validation={noWarnings}
        view="render"
        zoom="fit"
      />,
      { wrapper: withStudio(studio(rasterizePng)) }
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    const snapshotCard = screen.getByRole('region', {
      name: 'Snapshot preview',
    });
    const snapshotFrame = cardChildOf(
      snapshotCard,
      within(snapshotCard).getByTitle('Snapshot preview')
    );
    const [warning] = within(snapshotCard).getAllByText(
      'body[0]: No height estimate.'
    );
    expect(snapshotCard).toContainElement(warning ?? null);
    expect(snapshotFrame).not.toContainElement(warning ?? null);

    const pngCard = screen.getByRole('region', { name: 'PNG preview' });
    expect(within(pngCard).getAllByText('Rasterizer failed.')).not.toHaveLength(
      0
    );
    expect(
      pngCard.querySelector('[data-test-subj="surfaceFrame"]')
    ).not.toBeInTheDocument();
  });

  it.each([
    [['snapshot', 'png'], 'Snapshot preview'],
    [['html'], 'Web preview'],
  ] as const)('paints the preview canvas once in %j', (surfaces, card) => {
    render(
      <SurfaceBoard
        surfaces={surfaces}
        headingLevel={2}
        composition={composition('first')}
        validation={noWarnings}
        view="render"
        zoom="fit"
      />,
      { wrapper: withStudio(studio()) }
    );
    const section = screen.getByRole('region', { name: card });
    const canvases = [section, ...section.querySelectorAll('*')].filter(
      (element) =>
        declaredOf(element, 'background-image')?.includes('radial-gradient(')
    );
    expect(canvases).toHaveLength(1);
  });

  it('groups visual previews without redundant group headings or kind badges', () => {
    render(
      <SurfaceBoard
        surfaces={['snapshot', 'png']}
        headingLevel={2}
        composition={composition('first')}
        validation={noWarnings}
        view="render"
        zoom="fit"
      />,
      { wrapper: withStudio(studio()) }
    );

    expect(
      screen.getByRole('region', { name: 'Visual output previews' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Visual outputs' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Snapshot' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'PNG' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Image')).not.toBeInTheDocument();
    expect(screen.queryByText('Visual')).not.toBeInTheDocument();
    expect(screen.queryByText('Other outputs')).not.toBeInTheDocument();
  });

  it('titles each output one level below the heading the caller puts the board under', () => {
    const { rerender } = render(
      <SurfaceBoard
        surfaces={['snapshot', 'markdown']}
        headingLevel={3}
        composition={composition('first')}
        validation={noWarnings}
        view="render"
        zoom="fit"
      />,
      { wrapper: withStudio(studio()) }
    );
    expect(
      screen.getByRole('heading', { level: 3, name: 'Snapshot' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'Markdown' })
    ).toBeInTheDocument();

    rerender(
      <SurfaceBoard
        surfaces={['markdown']}
        headingLevel={3}
        composition={composition('first')}
        validation={noWarnings}
        view="render"
        zoom="fit"
      />
    );
    expect(
      screen.getByRole('heading', { level: 3, name: 'Markdown preview' })
    ).toBeInTheDocument();
  });

  it('uses HTML for combined browser outputs without a dropdown and keeps PNG separate', () => {
    vi.useFakeTimers();
    const props = {
      surfaces: ['react', 'html', 'snapshot', 'png'] as const,
      composition: composition('first'),
      validation: noWarnings,
      view: 'render' as const,
      zoom: 'fit' as const,
      headingLevel: 2 as const,
    };
    const { rerender } = render(<SurfaceBoard {...props} />, {
      wrapper: withStudio(studio()),
    });
    expect(
      screen.getByRole('region', { name: 'Web preview' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('HTML / Snapshot (no React context)')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'PNG preview' })
    ).toBeInTheDocument();
    expect(screen.queryByTitle('React preview')).toBeNull();
    expect(screen.getByTitle('HTML preview')).toBeInTheDocument();
    expect(screen.queryByTitle('Snapshot preview')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Enhancements (0/0)' })
    ).toBeDisabled();
    expect(
      screen.queryByRole('combobox', { name: 'Visual preview surface' })
    ).toBeNull();
    rerender(<SurfaceBoard {...props} surfaces={['snapshot']} />);
    expect(screen.getByTitle('Snapshot preview')).toBeInTheDocument();
    expect(
      screen.getByText('body[0]: No height estimate.')
    ).toBeInTheDocument();
    rerender(<SurfaceBoard {...props} surfaces={['snapshot']} view="source" />);
    expect(screen.getByText('<div>frame</div>')).toBeInTheDocument();
    rerender(<SurfaceBoard {...props} surfaces={['react', 'html']} />);
    expect(screen.getByTitle('HTML preview')).toBeInTheDocument();
    expect(screen.queryByTitle('Snapshot preview')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Compare pixels' })).toBeNull();
  });

  it('names React among the Web panel surfaces only when React has a context, and labels a lone React card by what it draws', () => {
    const props = {
      composition: composition('first'),
      validation: noWarnings,
      view: 'render' as const,
      zoom: 'fit' as const,
      headingLevel: 2 as const,
    };
    const { unmount } = render(
      <SurfaceBoard {...props} surfaces={['react', 'html', 'snapshot']} />,
      {
        wrapper: withStudio({
          ...studio(),
          createReactContext: () => ({}),
        }),
      }
    );
    expect(screen.getByText('HTML / React / Snapshot')).toBeInTheDocument();
    unmount();

    render(<SurfaceBoard {...props} surfaces={['react', 'markdown']} />, {
      wrapper: withStudio(studio()),
    });
    expect(screen.getByText('HTML (no React context)')).toBeInTheDocument();
  });

  it('centers every render in its card and insets the visual ones', () => {
    vi.useFakeTimers();
    const props = {
      surfaces: ['html', 'png', 'markdown'] as const,
      composition: composition('first'),
      validation: noWarnings,
      view: 'render' as const,
      zoom: 'fit' as const,
      headingLevel: 2 as const,
    };
    const frameOf = (name: string) => {
      const frame = screen
        .getByRole('region', { name })
        .querySelector('[data-test-subj="surfaceFrame"]');
      if (!frame) {
        throw new Error(`No frame in ${name}.`);
      }
      return frame;
    };
    // Never settles, so the PNG card keeps its frame and spinner.
    const rasterizePng: RasterizePng = () => new Promise(() => {});
    const value = studio(rasterizePng);
    const { rerender } = render(<SurfaceBoard {...props} />, {
      wrapper: withStudio({
        ...value,
        runtime: {
          ...value.runtime,
          surfaces: {
            ...value.runtime.surfaces,
            markdown: { render: () => 'Hi' },
          },
        } as unknown as StudioRuntime,
      }),
    });

    for (const name of ['Web preview', 'PNG preview']) {
      expect(declaredOf(frameOf(name), 'aspect-ratio')).toBeUndefined();
      expect(declaredOf(frameOf(name), 'justify-content')).toBe('safe center');
      expect(declaredOf(frameOf(name), 'padding')).toBe('24px');
    }
    expect(declaredOf(frameOf('Markdown preview'), 'justify-content')).toBe(
      'safe center'
    );
    expect(declaredOf(frameOf('Markdown preview'), 'padding')).toBe('0');

    rerender(<SurfaceBoard {...props} view="source" />);
    expect(
      declaredOf(frameOf('Web preview'), 'justify-content')
    ).toBeUndefined();
    expect(declaredOf(frameOf('Web preview'), 'padding')).toBeUndefined();
  });

  it('toggles registered HTML enhancements without a React context and disables them for Snapshot', () => {
    const reactRender = vi.fn(
      (_composition: Composition, _options: unknown) => (
        <p>Interactive output</p>
      )
    );
    const value = studio();
    const wrapper = withStudio({
      ...value,
      runtime: {
        ...value.runtime,
        enhancements: [{ id: 'copy', appliesTo: () => true }],
        packs: [{ enhancements: [{ id: 'copy', appliesTo: () => true }] }],
        surfaces: { ...value.runtime.surfaces, react: { render: reactRender } },
      } as unknown as StudioRuntime,
    });
    const props = {
      surfaces: ['react', 'html', 'snapshot'] as const,
      composition: composition('first'),
      validation: noWarnings,
      view: 'render' as const,
      zoom: 'fit' as const,
      headingLevel: 2 as const,
    };
    const { rerender } = render(<SurfaceBoard {...props} />, { wrapper });
    fireEvent.click(screen.getByRole('button', { name: 'Enhancements (0/1)' }));
    const toggle = screen.getByRole('checkbox', { name: 'copy' });
    expect(toggle).not.toBeChecked();
    expect(reactRender).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(htmlRender).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enhancements: ['copy'], scripts: 'host' })
    );
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(htmlRender).toHaveBeenLastCalledWith(expect.anything(), {
      minify: false,
    });
    rerender(<SurfaceBoard {...props} surfaces={['snapshot']} />);
    expect(
      screen.getByRole('button', { name: 'Enhancements (0/1)' })
    ).toBeDisabled();
  });

  it('treats an enhancement whose predicate throws on an invalid draft as not applicable', () => {
    const value = studio();
    const wrapper = withStudio({
      ...value,
      runtime: {
        ...value.runtime,
        enhancements: [
          {
            id: 'builds',
            appliesTo: () => {
              throw new TypeError('panes.flatMap is not a function');
            },
          },
          { id: 'copy', appliesTo: () => true },
        ],
      },
    });
    render(
      <SurfaceBoard
        surfaces={['html']}
        headingLevel={2}
        composition={composition('first')}
        validation={noWarnings}
        view="render"
        zoom="fit"
      />,
      { wrapper }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enhancements (0/1)' }));
    expect(screen.getByRole('checkbox', { name: 'copy' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'builds' })).toBeNull();
  });

  it('selects multiple named enhancements independently and disables selection in Source view', () => {
    const value = studio();
    const wrapper = withStudio({
      ...value,
      runtime: {
        ...value.runtime,
        enhancements: [
          { id: 'copy', name: 'Copy', appliesTo: () => true },
          { id: 'builds', name: 'Builds', appliesTo: () => true },
        ],
        packs: [
          {
            enhancements: [
              { id: 'copy', name: 'Copy', appliesTo: () => true },
              { id: 'builds', name: 'Builds', appliesTo: () => true },
            ],
          },
        ],
      } as unknown as StudioRuntime,
    });
    const props = {
      surfaces: ['html'] as const,
      composition: composition('first'),
      validation: noWarnings,
      view: 'render' as const,
      zoom: 'fit' as const,
      headingLevel: 2 as const,
    };
    const { rerender } = render(<SurfaceBoard {...props} />, { wrapper });
    fireEvent.click(screen.getByRole('button', { name: 'Enhancements (0/2)' }));
    const copy = screen.getByRole('checkbox', { name: 'Copy' });
    const builds = screen.getByRole('checkbox', { name: 'Builds' });
    expect(copy).not.toBeChecked();
    expect(builds).not.toBeChecked();
    fireEvent.click(copy);
    expect(htmlRender).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enhancements: ['copy'], scripts: 'host' })
    );
    fireEvent.click(builds);
    expect(htmlRender).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enhancements: ['copy', 'builds'] })
    );
    fireEvent.click(copy);
    expect(htmlRender).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enhancements: ['builds'] })
    );
    rerender(<SurfaceBoard {...props} view="source" />);
    expect(
      screen.getByRole('button', { name: 'Enhancements (1/2)' })
    ).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Builds' })).toBeDisabled();
    rerender(<SurfaceBoard {...props} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Builds' }));
    expect(htmlRender).toHaveBeenLastCalledWith(expect.anything(), {
      minify: false,
    });
  });

  it('offers only enhancements that apply to the composition, including nested nodes', () => {
    const value = studio();
    const wrapper = withStudio({
      ...value,
      runtime: {
        ...value.runtime,
        primitives: [
          {
            type: 'container',
            children: () => [{ node: { type: 'copyable' }, path: 'content' }],
          },
        ],
        enhancements: [
          {
            id: 'copy',
            appliesTo: (body: Composition['body'], walk: ChildNodeWalker) =>
              someBodyNode(
                body,
                'react',
                (node) =>
                  typeof node === 'object' &&
                  node !== null &&
                  'type' in node &&
                  node.type === 'copyable',
                walk
              ),
          },
        ],
        packs: [
          {
            enhancements: [
              {
                id: 'copy',
                appliesTo: (body: Composition['body'], walk: ChildNodeWalker) =>
                  someBodyNode(
                    body,
                    'react',
                    (node) =>
                      typeof node === 'object' &&
                      node !== null &&
                      'type' in node &&
                      node.type === 'copyable',
                    walk
                  ),
              },
            ],
          },
        ],
      } as unknown as StudioRuntime,
    });
    const props = {
      surfaces: ['html'] as const,
      composition: composition('first'),
      validation: noWarnings,
      view: 'render' as const,
      zoom: 'fit' as const,
      headingLevel: 2 as const,
    };
    const { rerender } = render(<SurfaceBoard {...props} />, { wrapper });
    expect(
      screen.getByRole('button', { name: 'Enhancements (0/0)' })
    ).toBeDisabled();
    rerender(
      <SurfaceBoard {...props} composition={composition('container')} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enhancements (0/1)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'copy' }));
    expect(htmlRender).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enhancements: ['copy'] })
    );
    rerender(<SurfaceBoard {...props} />);
    expect(
      screen.getByRole('button', { name: 'Enhancements (0/0)' })
    ).toBeDisabled();
    expect(htmlRender).toHaveBeenLastCalledWith(expect.anything(), {
      minify: false,
    });
  });

  it('reports a selected snapshot failure without replacing the other preview choices', () => {
    vi.useFakeTimers();
    snapshotRender.mockImplementationOnce(() => {
      throw new Error('Frame failed.');
    });
    const props = {
      surfaces: ['snapshot'] as const,
      composition: composition('first'),
      validation: noWarnings,
      view: 'render' as const,
      zoom: 'fit' as const,
      headingLevel: 2 as const,
    };
    const { rerender } = render(<SurfaceBoard {...props} />, {
      wrapper: withStudio(studio()),
    });
    expect(screen.getByText('Frame failed.')).toBeInTheDocument();
    rerender(<SurfaceBoard {...props} surfaces={['react', 'html']} />);
    expect(screen.queryByText('Frame failed.')).toBeNull();
    expect(screen.getByTitle('HTML preview')).toBeInTheDocument();
  });

  it('offers a Workbench route when a reference example fails to render', () => {
    htmlRender.mockImplementationOnce(() => {
      throw new Error('HTML renderer failed.');
    });
    render(
      <SurfaceBoard
        surfaces={['html']}
        headingLevel={2}
        composition={composition('first')}
        validation={noWarnings}
        view="render"
        zoom="fit"
        errorHref="#/dev/first/0"
      />,
      { wrapper: withStudio(studio()) }
    );

    expect(screen.getByText('HTML renderer failed.')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open this example in Workbench' })
    ).toHaveAttribute('href', '#/dev/first/0');
  });
});
