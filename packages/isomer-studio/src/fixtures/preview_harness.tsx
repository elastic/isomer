/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import type { Composition } from '@elastic/isomer-sdk';
import type { ValidationResult } from '@elastic/isomer-sdk/assembly';
import { act } from '@testing-library/react';

import type { StudioRuntime } from '../config';
import type { StudioContextValue } from '../studio_context';
import { StudioContextProvider } from '../studio_context';
import type { RasterizePng } from '../types';

export class FakeResizeObserver {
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

export const getter = <
  K extends 'clientWidth' | 'scrollWidth' | 'scrollHeight',
>(
  key: K,
  get: (element: Element) => number
) =>
  vi.spyOn(Element.prototype, key, 'get').mockImplementation(function (
    this: Element
  ) {
    return get(this);
  });

export const composition = (title: string): Composition => ({
  type: 'view',
  body: [{ type: title }],
});

export const noWarnings: ValidationResult = {
  valid: true,
  errors: [],
  warnings: [],
};

export const htmlRender = vi.fn((_composition: Composition) => ({
  html: '<p>Hi</p>',
}));

export const snapshotRender = vi.fn(() => ({
  html: '<div>frame</div>',
  css: '',
  width: 1920,
  height: 1080,
  warnings: [{ path: 'body[0]', message: 'No height estimate.' }],
}));

// The previews read only these renderers and `rasterizePng` from the Studio.
export const studio = (rasterizePng?: RasterizePng) =>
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

export const withStudio =
  (value: StudioContextValue) =>
  ({ children }: { children: ReactNode }) => (
    <StudioContextProvider {...{ value }}>{children}</StudioContextProvider>
  );

/**
 * The last value of `property` the element's own emotion classes declare.
 * jsdom computes no `aspect-ratio` and drops `safe center`, so this reads the
 * injected rules instead.
 */
export const declaredOf = (element: Element, property: string) =>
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

/** Registers the `ResizeObserver` stub and the mock resets every preview test needs. */
export const setUpPreviewHarness = () => {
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
};
