/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createElement } from 'react';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import {
  definePrimitive,
  definePrimitivePack,
  type PackDistillery,
  type PrimitiveNode,
  type StyledRenderContext,
} from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import { act, render, screen, within } from '@testing-library/react';
import { z } from 'zod';

import { componentsPack } from '../fixtures/components_pack';
import { describeRuntime } from '../model/describe_runtime';
import { readExamples } from '../model/read_examples';
import { IsomerStudio } from '../studio';

import { GALLERY_COLUMNS } from './gallery_view';

const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
  packs: [componentsPack],
});

const handle = { key: 'root', readableName: 'box-root', moduleName: 'box' };

/** A stand-in Distillery that renders one rule per handle a collector saw. */
const distillery: PackDistillery = {
  registry: {
    module: (name) => (name === 'box' ? { handleList: [handle] } : undefined),
  },
  artifactCollector: () => {
    const used = new Set<string>();
    return Object.assign(
      {
        useHandles: (handles: readonly { readableName: string }[]) =>
          handles.forEach(({ readableName }) => used.add(readableName)),
      },
      { used }
    );
  },
  renderStyles: (collector) =>
    [...(collector as unknown as { used: Set<string> }).used]
      .map((name) => `.${name}{color:red}`)
      .join(''),
};

interface BoxNode extends PrimitiveNode {
  type: 'box';
  text: string;
}

const styledRuntime = createIsomerRuntime<unknown, StyledRenderContext>({
  packs: [
    definePrimitivePack({
      id: 'test.styled',
      distillery,
      primitives: [
        definePrimitive<BoxNode>({
          type: 'box',
          catalog: {
            type: 'box',
            purpose: 'A styled box.',
            useWhen: ['A test needs a styled node.'],
            avoidWhen: ['Always, outside tests.'],
            example: { type: 'box', text: 'Box' },
          },
          examples: [{ type: 'box', text: 'Box' }],
          schema: z.object({ type: z.literal('box'), text: z.string() }),
          renderers: {
            react: (node, { context }) =>
              createElement(
                'p',
                {
                  className: (
                    context as StyledRenderContext
                  ).resolveClassName?.(handle),
                },
                node.text
              ),
            text: (node) => node.text,
            markdown: (node) => md.paragraph(node.text),
          },
        }),
      ],
    }),
  ],
});

const exampleCount = runtime.primitives.reduce(
  (count, definition) => count + readExamples(definition).length,
  0
);

class MockObserver {
  static readonly observers: MockObserver[] = [];

  readonly observe = vi.fn();

  readonly disconnect = vi.fn();

  readonly unobserve = vi.fn();

  readonly root = null;

  readonly rootMargin = '';

  readonly thresholds = [0];

  constructor(
    private readonly callback: (
      entries: IntersectionObserverEntry[],
      observer: MockObserver
    ) => void,
    readonly options?: IntersectionObserverInit
  ) {
    MockObserver.observers.push(this);
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  intersect() {
    this.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      this
    );
  }

  leave() {
    this.callback(
      [{ isIntersecting: false } as IntersectionObserverEntry],
      this
    );
  }
}

const previewObservers = () =>
  MockObserver.observers.filter(
    ({ observe }) => !observe.mock.calls.some(([{ id }]) => id)
  );

const previews = () =>
  screen.queryAllByTitle('HTML (no React context) preview');

describe('GalleryView', () => {
  beforeEach(() => {
    MockObserver.observers.length = 0;
    window.location.hash = '#/docs/gallery';
    vi.stubGlobal('IntersectionObserver', MockObserver);
  });

  afterEach(() => {
    window.location.hash = '';
    vi.unstubAllGlobals();
  });

  it('mounts the first row immediately and the rest as they near the viewport', () => {
    render(<IsomerStudio {...{ runtime }} />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Gallery' })
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: /Open .+ in Workbench/ })
    ).toHaveLength(exampleCount);
    expect(previews()).toHaveLength(GALLERY_COLUMNS);
    expect(previewObservers()).toHaveLength(exampleCount - GALLERY_COLUMNS);

    act(() => {
      previewObservers().forEach((observer) => observer.intersect());
    });

    expect(previews()).toHaveLength(exampleCount);

    act(() => {
      previewObservers().forEach((observer) => observer.leave());
    });

    expect(previews()).toHaveLength(GALLERY_COLUMNS);
  });

  it('keeps every preview, and the landmarks inside it, out of the accessibility tree', () => {
    render(<IsomerStudio {...{ runtime }} />);
    act(() => {
      previewObservers().forEach((observer) => observer.intersect());
    });

    expect(previews()).toHaveLength(exampleCount);
    for (const preview of previews()) {
      expect(preview.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(preview.closest('[inert]')).not.toBeNull();
    }
  });

  it('watches from the scrolling page, and keeps an unmounted preview at the shape it had', () => {
    render(<IsomerStudio {...{ runtime }} />);
    const [first, second] = previewObservers();
    expect(first!.options?.root).toBe(screen.getByRole('main'));
    const placeholders = () =>
      document.querySelectorAll<HTMLElement>('[inert] > div:empty');
    const before = placeholders().length;

    const size = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400);
    try {
      act(() => second!.leave());
      act(() => first!.intersect());
      act(() => first!.leave());
    } finally {
      size.mockRestore();
      vi.restoreAllMocks();
    }

    const shaped = [...placeholders()].filter(({ style }) =>
      Boolean(style.aspectRatio)
    );
    expect(placeholders()).toHaveLength(before);
    expect(shaped.map(({ style }) => style.aspectRatio)).toEqual([
      String(400 / 300),
    ]);
  });

  it('lists each group in an "On this page" gutter', () => {
    render(<IsomerStudio {...{ runtime }} />);

    const toc = screen.getByRole('navigation', { name: 'On this page' });
    const titles = describeRuntime(runtime).groups.map(({ title }) => title);
    expect(
      within(toc)
        .getAllByRole('button')
        .map(({ textContent }) => textContent)
    ).toEqual(titles);
    expect(within(toc).getAllByRole('button')[0]).toHaveAttribute(
      'aria-current',
      'location'
    );
  });

  it("renders with React, styled into each preview's shadow root, when the packs' style adapter can", async () => {
    render(<IsomerStudio runtime={styledRuntime} />);

    expect(screen.getByText('Rendered with React.')).toBeInTheDocument();
    const [preview] = screen.getAllByTitle('React preview');
    await act(() => Promise.resolve());
    const root = preview!.shadowRoot!;
    expect(root.querySelector('p.box-root')).not.toBeNull();
    expect(
      [...root.querySelectorAll('style')].map(({ textContent }) => textContent)
    ).toContain('.box-root{color:red}');
    expect(document.head.textContent).not.toContain('.box-root');
  });

  it('says when previews fall back to HTML', () => {
    render(<IsomerStudio {...{ runtime }} />);

    expect(
      screen.getByText('Rendered with HTML (no React context).')
    ).toBeInTheDocument();
  });
});
