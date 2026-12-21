/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChildNodeWalker, Composition } from '@elastic/isomer-sdk';
import { someBodyNode } from '@elastic/isomer-sdk';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import type { StudioRuntime } from '../config';
import {
  composition,
  declaredOf,
  htmlRender,
  noWarnings,
  setUpPreviewHarness,
  snapshotRender,
  studio,
  withStudio,
} from '../fixtures/preview_harness';
import type { RasterizePng } from '../types';

import { SurfaceBoard } from './surface_board';

setUpPreviewHarness();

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
