/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import { render, screen } from '@testing-library/react';

import type { StudioRuntime } from '../config';
import {
  composition,
  htmlRender,
  setUpPreviewHarness,
  studio,
  withStudio,
} from '../fixtures/preview_harness';
import type { StudioContextValue } from '../studio_context';

import { ReactSurface } from './react_surface';

setUpPreviewHarness();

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
