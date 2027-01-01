/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { createIsomerRuntime, defineView } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { z } from 'zod';

import { componentsPack } from '../fixtures/components_pack';
import { createShim } from '../model/compile_jsx';
import { describeRuntime } from '../model/describe_runtime';
import type { StudioContextValue } from '../studio_context';
import { StudioContextProvider } from '../studio_context';

import { ViewPage } from './view_page';

const boardThemes = vi.hoisted(() => [] as unknown[]);

vi.mock('../surfaces/surface_board', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../surfaces/surface_board')>();
  return {
    ...actual,
    SurfaceBoard: (props: Parameters<typeof actual.SurfaceBoard>[0]) => {
      boardThemes.push(props.composition.theme);
      return actual.SurfaceBoard(props);
    },
  };
});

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
    type: 'composition',
    body: [{ type: 'callout', title: 'All good', body: 'Built fine.' }],
  }),
});

const fixtures = defineView({
  id: 'fixtures',
  title: 'Fixture view',
  answers: [],
  input: z.object({ run: z.string().min(1) }),
  examples: [
    { name: 'First run', group: 'Active', input: { run: 'first' } },
    { name: 'Loose run', input: { run: 'loose' } },
    { name: 'Second run', group: 'Active', input: { run: 'second' } },
  ],
  build: ({ input: { run } }) => ({
    type: 'composition',
    body: [{ type: 'callout', title: `Run ${run}`, body: 'Built.' }],
  }),
});

const themed = defineView({
  id: 'themed',
  title: 'Themed view',
  answers: [],
  build: () => ({
    type: 'composition',
    theme: 'light',
    body: [{ type: 'callout', title: 'Lit', body: 'Always light.' }],
  }),
});

const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
  packs: [componentsPack],
  views: [broken, empty, ok, fixtures, themed],
});

const value: StudioContextValue = {
  runtime,
  apps: [],
  docs: describeRuntime(runtime),
  shim: createShim(runtime.primitives),
  schemaFor: () => undefined,
  theme: 'light',
  compose: (nodes) => ({ type: 'composition', body: [...nodes] }),
};

const renderPage = (id: string, theme: StudioContextValue['theme'] = 'light') =>
  render(
    <EuiProvider>
      <StudioContextProvider value={{ ...value, theme }}>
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
    await waitFor(() =>
      expect(document.body.textContent).toContain('All good')
    );
    expect(
      screen.queryByText('The view could not be built')
    ).not.toBeInTheDocument();
  });

  it("draws a view without a theme in the Studio's theme", async () => {
    boardThemes.length = 0;
    renderPage('ok', 'dark');
    await waitFor(() => expect(boardThemes).not.toHaveLength(0));
    expect(new Set(boardThemes)).toEqual(new Set(['dark']));
  });

  it('keeps the theme a view sets', async () => {
    boardThemes.length = 0;
    renderPage('themed', 'dark');
    await waitFor(() => expect(boardThemes).not.toHaveLength(0));
    expect(new Set(boardThemes)).toEqual(new Set(['light']));
  });

  it('switches every output between its render and its source', async () => {
    renderPage('ok');
    await waitFor(() =>
      expect(document.body.textContent).toContain('All good')
    );
    expect(document.body.textContent).not.toContain('**All good**');
    fireEvent.click(screen.getByRole('button', { name: 'Output source' }));
    await waitFor(() =>
      expect(document.body.textContent).toContain('**All good**')
    );
  });

  it('opens on the first example and loads the one picked, grouped by group', async () => {
    renderPage('fixtures');
    // EUI's test build gives every form row the same generated id, so labels can't tell the two apart.
    const editor = document.querySelector('textarea')!;
    expect(JSON.parse(editor.value)).toEqual({
      run: 'first',
    });
    await waitFor(() =>
      expect(document.body.textContent).toContain('Run first')
    );

    const picker = screen.getByRole('combobox');
    expect(picker).toHaveValue('First run');
    fireEvent.click(picker);
    const listbox = await screen.findByRole('listbox');
    expect(
      [...listbox.querySelectorAll('[role="option"], .euiComboBoxTitle')].map(
        ({ textContent }) => textContent
      )
    ).toEqual(['Active', 'First run', 'Second run', 'Loose run']);
    fireEvent.click(screen.getByRole('option', { name: 'Second run' }));

    expect(JSON.parse(editor.value)).toEqual({
      run: 'second',
    });
    await waitFor(() =>
      expect(document.body.textContent).toContain('Run second')
    );

    fireEvent.change(editor, { target: { value: '{"run": "edited"}' } });
    expect(picker).toHaveValue('');
  });

  it('shows no example picker for a view without examples', () => {
    renderPage('ok');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('says so for an unregistered view', () => {
    renderPage('gone');
    expect(
      screen.getByText(/No view .gone. is registered/)
    ).toBeInTheDocument();
  });
});
