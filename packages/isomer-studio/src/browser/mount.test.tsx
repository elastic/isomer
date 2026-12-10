/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { act, screen, waitFor } from '@testing-library/react';

import type { LoadedStudioConfig, StudioApp, StudioConfig } from '../config';
import { componentsPack } from '../fixtures/components_pack';

import { mountStudio } from './mount';

vi.mock('../dev/monaco_editor', async () => {
  const { createElement } =
    await vi.importActual<typeof import('react')>('react');
  return { MonacoEditor: () => createElement('textarea') };
});

const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
  packs: [componentsPack],
});

const app = (id: string): StudioApp => ({
  id,
  title: `App ${id}`,
  load: () => Promise.resolve({ default: () => <p>{id}</p> }),
});

describe('mountStudio', () => {
  beforeEach(() => {
    window.location.hash = '#/dev';
    document.body.innerHTML = '<div id="root"></div>';
  });

  it('keeps the last valid apps when an update brings invalid ones', async () => {
    const config: StudioConfig = { runtime, apps: [app('first')] };
    let studio: ReturnType<typeof mountStudio> | undefined;
    act(() => {
      studio = mountStudio(config, {});
    });
    expect(
      await screen.findByRole('button', { name: 'App first' })
    ).toBeInTheDocument();

    const invalid = [{ ...app('second'), load: 'app.tsx' }];
    act(() =>
      studio?.update({ runtime, apps: invalid as unknown as StudioApp[] }, {})
    );

    expect(
      await screen.findByText('apps[0] ("second"): load must be a function.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'App first' })
    ).toBeInTheDocument();

    act(() => studio?.update({ runtime, apps: [app('third')] }, {}));
    expect(
      await screen.findByRole('button', { name: 'App third' })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('apps[0] ("second"): load must be a function.')
    ).toBeNull();
  });

  it('mounts presets alone, handing the host the runtime they make, and keeps it through presets that do not merge', async () => {
    const host = vi.fn((config: LoadedStudioConfig) => {
      expect(config.runtime.primitives.length).toBeGreaterThan(0);
      return {};
    });
    let studio: ReturnType<typeof mountStudio> | undefined;
    act(() => {
      studio = mountStudio(
        {
          title: 'Presets',
          presets: [{ name: 'Components', packs: [componentsPack] }],
        },
        host
      );
    });
    expect(await screen.findAllByText('Callout')).not.toHaveLength(0);
    expect(host).toHaveBeenCalledTimes(1);

    act(() => studio?.update({ presets: [{ name: 'Empty' }] }, host));

    expect(
      await screen.findByText(
        'The config needs a runtime, or presets that bring packs.'
      )
    ).toBeInTheDocument();
    expect(screen.getAllByText('Callout')).not.toHaveLength(0);
  });

  it("keeps the page's tab title across a hot update", async () => {
    let studio: ReturnType<typeof mountStudio> | undefined;
    act(() => {
      studio = mountStudio({ runtime, title: 'Pack' }, {});
    });
    await waitFor(() => expect(document.title).toMatch(/ · Workbench · Pack$/));
    const { title } = document;

    act(() => studio?.update({ runtime, title: 'Pack' }, {}));

    expect(document.title).toBe(title);
  });
});
