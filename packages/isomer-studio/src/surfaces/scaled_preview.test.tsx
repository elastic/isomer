/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';

import {
  declaredOf,
  FakeResizeObserver,
  getter,
  setUpPreviewHarness,
} from '../fixtures/preview_harness';

import { ScaledPreview } from './scaled_preview';

setUpPreviewHarness();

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
