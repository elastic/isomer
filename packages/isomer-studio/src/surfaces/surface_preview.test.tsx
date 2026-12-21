/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { render } from '@testing-library/react';

import {
  composition,
  FakeResizeObserver,
  getter,
  htmlRender,
  noWarnings,
  setUpPreviewHarness,
  studio,
  withStudio,
} from '../fixtures/preview_harness';

import { SurfacePreview } from './surface_preview';

setUpPreviewHarness();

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
