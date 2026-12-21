/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import { css } from '@emotion/react';
import { act, fireEvent, render, screen } from '@testing-library/react';

import {
  composition,
  declaredOf,
  setUpPreviewHarness,
} from '../fixtures/preview_harness';
import type { RasterizePng } from '../types';

import { PngSurface } from './png_surface';

setUpPreviewHarness();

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
