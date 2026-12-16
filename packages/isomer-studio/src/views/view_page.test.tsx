/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { createIsomerRuntime, defineView } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { render, screen, waitFor } from '@testing-library/react';

import { componentsPack } from '../fixtures/components_pack';
import { createShim } from '../model/compile_jsx';
import { describeRuntime } from '../model/describe_runtime';
import type { StudioContextValue } from '../studio_context';
import { StudioContextProvider } from '../studio_context';

import { ViewPage } from './view_page';

const broken = defineView({
  id: 'broken',
  title: 'Broken view',
  description: 'Always throws.',
  answers: ['why is it broken'],
  build: () => {
    throw new Error('build blew up');
  },
});

const empty = defineView({
  id: 'empty',
  title: 'Empty view',
  description: 'Returns nothing.',
  answers: [],
  build: () => undefined as never,
});

const ok = defineView({
  id: 'ok',
  title: 'Working view',
  description: 'Builds a callout.',
  answers: [],
  build: () => ({
    type: 'view',
    body: [{ type: 'callout', title: 'All good', body: 'Built fine.' }],
  }),
});

const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
  packs: [componentsPack],
  views: [broken, empty, ok],
});

const value: StudioContextValue = {
  runtime,
  apps: [],
  docs: describeRuntime(runtime),
  shim: createShim(runtime.primitives),
  schemaFor: () => undefined,
  theme: 'light',
  compose: (nodes) => ({ type: 'view', body: [...nodes] }),
};

const renderPage = (id: string) =>
  render(
    <EuiProvider>
      <StudioContextProvider {...{ value }}>
        <ViewPage {...{ id }} />
      </StudioContextProvider>
    </EuiProvider>
  );

describe('ViewPage', () => {
  it('shows the view and the error its build throws', async () => {
    renderPage('broken');
    expect(
      screen.getByRole('heading', { name: 'Broken view' })
    ).toBeInTheDocument();
    expect(screen.getByText('why is it broken')).toBeInTheDocument();
    expect(await screen.findByText('build blew up')).toBeInTheDocument();
  });

  it('shows an error, not a crash, when the builder returns nothing', async () => {
    renderPage('empty');
    expect(
      await screen.findByText('The view could not be built')
    ).toBeInTheDocument();
  });

  it('builds a view and shows no error', async () => {
    renderPage('ok');
    expect(
      await screen.findByRole('button', { name: 'Request view' })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByText('The view could not be built')
      ).not.toBeInTheDocument()
    );
  });

  it('says so for an unregistered view', () => {
    renderPage('gone');
    expect(
      screen.getByText(/No view .gone. is registered/)
    ).toBeInTheDocument();
  });
});
