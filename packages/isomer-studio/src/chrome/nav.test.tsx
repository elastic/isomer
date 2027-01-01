/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { fireEvent, render, screen, within } from '@testing-library/react';

import type { StudioApp } from '../config';
import { componentsPack } from '../fixtures/components_pack';
import { createShim } from '../model/compile_jsx';
import { describeRuntime } from '../model/describe_runtime';
import type { StudioContextValue } from '../studio_context';
import { StudioContextProvider } from '../studio_context';

import type { StudioNavProps } from './nav';
import { StudioNav } from './nav';

const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
  packs: [componentsPack],
});

const decks: StudioApp = {
  id: 'decks',
  title: 'Decks',
  load: () => Promise.reject(new Error('never loaded')),
  pages: [
    { path: 'about', title: 'About decks' },
    { path: 'isomer', title: 'Isomer', section: 'Shown' },
    { path: 'isomer/3', title: 'Isomer, slide 3', section: 'Shown' },
    { path: 'drafts/a', title: 'Draft A', section: 'Drafts' },
  ],
};

const value: StudioContextValue = {
  runtime,
  apps: [decks],
  docs: describeRuntime(runtime),
  shim: createShim(runtime.primitives),
  schemaFor: () => undefined,
  theme: 'light',
  compose: (nodes) => ({ type: 'composition', body: [...nodes] }),
};

const renderNav = (props: Partial<StudioNavProps> = {}) => {
  const onSelectApp = vi.fn();
  const onToggle = vi.fn();
  const onCompose = vi.fn();
  render(
    <EuiProvider>
      <StudioContextProvider {...{ value }}>
        <StudioNav
          page="callout"
          isOpen
          {...{ onToggle, onCompose }}
          onClose={() => undefined}
          onSelect={() => undefined}
          {...{ onSelectApp }}
          onSelectView={() => undefined}
          {...props}
        />
      </StudioContextProvider>
    </EuiProvider>
  );
  return {
    nav: screen.getByRole('navigation'),
    onSelectApp,
    onToggle,
    onCompose,
  };
};

const isBefore = (a: HTMLElement, b: HTMLElement) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

const pageList = () => screen.getByRole('list', { name: 'Decks pages' });

const texts = (elements: readonly HTMLElement[]) =>
  elements.map(({ textContent }) => textContent);

describe('StudioNav app pages', () => {
  it('places the collapse toggle after the filter in the same toolbar', () => {
    const { onToggle } = renderNav();
    const filter = screen.getByRole('searchbox', { name: 'Filter primitives' });
    const toggle = screen.getByRole('button', {
      name: 'Collapse primitive navigation',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(isBefore(filter, toggle)).toBe(true);
    expect(toggle.parentElement).toContainElement(filter);
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  beforeEach(() => {
    window.localStorage.removeItem('isomer-studio:nav-closed-groups');
  });

  it('lists pages under their app and sections, and opens the app at a page', () => {
    const { onSelectApp } = renderNav();
    const list = pageList();

    expect(texts(within(list).getAllByRole('button'))).toEqual([
      'About decks',
      'Isomer',
      'Isomer, slide 3',
      'Draft A',
    ]);
    expect(
      within(list)
        .getAllByRole('list')
        .map((section) => section.getAttribute('aria-label'))
    ).toEqual(['Shown', 'Drafts']);
    expect(
      texts(
        within(within(list).getByRole('list', { name: 'Drafts' })).getAllByRole(
          'button'
        )
      )
    ).toEqual(['Draft A']);

    fireEvent.click(within(list).getByRole('button', { name: 'Isomer' }));
    expect(onSelectApp).toHaveBeenLastCalledWith('decks', 'isomer');
    fireEvent.click(screen.getByRole('button', { name: 'Decks' }));
    expect(onSelectApp).toHaveBeenLastCalledWith('decks');
  });

  it.each([
    ['isomer/3/2', 'Isomer, slide 3'],
    ['isomer/2', 'Isomer'],
    ['elsewhere', 'Decks'],
  ])('marks the longest page at or above %j as current', (appPath, current) => {
    const { nav } = renderNav({ app: 'decks', appPath });
    const [only, ...rest] = within(nav).getAllByRole('button', {
      current: 'page',
    });
    expect(rest).toEqual([]);
    expect(only).toHaveAccessibleName(current);
  });

  it('narrows pages to titles matching the filter', () => {
    const { nav } = renderNav();
    fireEvent.change(
      within(nav).getByRole('searchbox', { name: 'Filter primitives' }),
      { target: { value: 'slide 3' } }
    );
    expect(texts(within(pageList()).getAllByRole('button'))).toEqual([
      'Isomer, slide 3',
    ]);
    expect(within(pageList()).getAllByRole('list')).toHaveLength(1);

    fireEvent.change(
      within(nav).getByRole('searchbox', { name: 'Filter primitives' }),
      { target: { value: 'nothing like this' } }
    );
    expect(screen.queryByRole('list', { name: 'Decks pages' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Decks' })).toBeInTheDocument();
  });

  it('shows only the app on the collapsed rail', () => {
    const { nav, onSelectApp } = renderNav({
      isOpen: false,
      app: 'decks',
      appPath: 'isomer/3',
    });
    expect(screen.queryByRole('list', { name: 'Decks pages' })).toBeNull();
    expect(within(nav).queryByRole('button', { name: 'Isomer' })).toBeNull();

    const app = within(nav).getByRole('button', { name: 'Decks' });
    expect(app).toHaveAttribute('aria-current', 'page');
    fireEvent.click(app);
    expect(onSelectApp).toHaveBeenLastCalledWith('decks');
  });
});

describe('StudioNav gallery link', () => {
  it.each([
    ['primitive', false],
    ['gallery', true],
  ] as const)(
    'is listed on a %s page and opens the gallery',
    (_page, current) => {
      const onSelect = vi.fn();
      const { nav } = renderNav({
        page: current ? 'gallery' : 'callout',
        onSelect,
      });
      const gallery = within(nav).getByRole('button', { name: 'Gallery' });

      if (current) {
        expect(gallery).toHaveAttribute('aria-current', 'page');
      } else {
        expect(gallery).not.toHaveAttribute('aria-current');
      }
      fireEvent.click(gallery);
      expect(onSelect).toHaveBeenLastCalledWith('gallery');
    }
  );

  it('sits between the apps and the first primitive group', () => {
    const { nav } = renderNav();
    const gallery = within(nav).getByRole('button', { name: 'Gallery' });
    const first = value.docs.primitives[0]?.label ?? '';
    expect(
      isBefore(within(nav).getByRole('button', { name: 'Decks' }), gallery)
    ).toBe(true);
    expect(
      isBefore(gallery, within(nav).getByRole('button', { name: first }))
    ).toBe(true);
  });

  it('follows the apps on the collapsed rail', () => {
    const { nav } = renderNav({ isOpen: false });
    const gallery = within(nav).getByRole('button', { name: 'Gallery' });
    expect(
      isBefore(within(nav).getByRole('button', { name: 'Decks' }), gallery)
    ).toBe(true);
  });
});

describe('StudioNav composition link', () => {
  it.each([true, false])(
    'sits directly above Gallery, open %s, and opens the editor',
    (isOpen) => {
      const { nav, onCompose } = renderNav({ isOpen });
      const buttons = within(nav).getAllByRole('button');
      const compose = within(nav).getByRole('button', { name: 'Composition' });
      expect(buttons[buttons.indexOf(compose) + 1]).toBe(
        within(nav).getByRole('button', { name: 'Gallery' })
      );
      fireEvent.click(compose);
      expect(onCompose).toHaveBeenCalledOnce();
    }
  );

  it('is current while composing, and no primitive is', () => {
    const { nav } = renderNav({ isComposing: true });
    expect(
      within(nav).getByRole('button', { name: 'Composition' })
    ).toHaveAttribute('aria-current', 'page');
    expect(
      within(nav).queryAllByRole('button', { current: 'page' })
    ).toHaveLength(1);
  });
});

describe('StudioNav compact behavior', () => {
  it('stays collapsed on hover and focus until expanded', () => {
    const { nav, onToggle } = renderNav({
      isOpen: false,
      isCompact: true,
    });
    const expand = screen.getByRole('button', {
      name: 'Expand primitive navigation',
    });

    fireEvent.mouseEnter(nav);
    fireEvent.focus(expand);
    expect(
      screen.queryByRole('searchbox', { name: 'Filter primitives' })
    ).not.toBeInTheDocument();
    expect(expand).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(expand);
    expect(onToggle).toHaveBeenCalledOnce();
  });
});
