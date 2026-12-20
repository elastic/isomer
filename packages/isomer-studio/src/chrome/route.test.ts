/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { definePrimitivePack } from '@elastic/isomer-sdk';
import { act, renderHook } from '@testing-library/react';

import { callout, componentsPack, divider } from '../fixtures/components_pack';
import { describeRuntime } from '../model/describe_runtime';

import {
  formatLocation,
  formatRoute,
  HOME,
  parseLocation,
  parseRoute,
  useStudioRoute,
} from './route';

const docs = describeRuntime(
  createIsomerRuntime<unknown, StyledRenderContext>({ packs: [componentsPack] })
);
const first = parseRoute('', docs);

describe('parseLocation', () => {
  it('reads a view route for a registered id, and round-trips an encoded one', () => {
    expect(parseLocation('#/view/a%20b', docs, [], ['a b'])).toEqual({
      view: 'a b',
    });
    expect(formatLocation({ view: 'a b' })).toBe('#/view/a%20b');
    expect(parseLocation('#/view/gone', docs, [], ['a b'])).toEqual({
      home: true,
      missing: '#/view/gone',
    });
  });

  it('reads an app route, keeping slashes in its path', () => {
    expect(parseLocation('#/app/deck/a/b/3', docs, ['deck'], [])).toEqual({
      app: 'deck',
      path: 'a/b/3',
    });
    expect(parseLocation('#/app/deck', docs, ['deck'], [])).toEqual({
      app: 'deck',
      path: '',
    });
  });

  it('encodes an app path in the hash and decodes it back', () => {
    const location = { app: 'deck', path: 'my deck/50%/a#b?c' };
    expect(formatLocation(location)).toBe(
      '#/app/deck/my%20deck/50%25/a%23b%3Fc'
    );
    expect(parseLocation(formatLocation(location), docs, ['deck'], [])).toEqual(
      location
    );
    expect(parseLocation('#/app/deck/100%', docs, ['deck'], [])).toEqual({
      app: 'deck',
      path: '100%',
    });
  });

  it('opens Home for an empty hash or #/home', () => {
    for (const hash of ['', '#', '#/', '#/home']) {
      expect(parseLocation(hash, docs, ['deck'], [])).toEqual(HOME);
    }
    expect(formatLocation(HOME)).toBe('#/home');
  });

  it('opens Home and names the hash, as written, for an unknown app or first segment', () => {
    for (const hash of [
      '#/app/gone/a',
      '#app/gone/a',
      '#/app',
      '#/nope/callout',
    ]) {
      const location = parseLocation(hash, docs, ['deck'], []);
      expect(location).toEqual({ home: true, missing: hash });
      expect(formatLocation(location)).toBe('#/home');
    }
  });

  it('names a hash that matches no primitive, and still shows the first one', () => {
    expect(parseLocation('#/dev/gone/0', docs, [], [])).toEqual({
      ...first,
      missing: '#/dev/gone/0',
    });
    expect(parseLocation('#/dev/gallery', docs, [], [])).toHaveProperty(
      'missing',
      '#/dev/gallery'
    );
    for (const hash of [
      '#/dev/callout/0',
      '#/docs/gallery',
      '#/dev',
      '#/docs/',
    ]) {
      expect(parseLocation(hash, docs, [], [])).not.toHaveProperty('missing');
    }
  });

  it('reads the composition editor and its query, and writes it back', () => {
    expect(parseLocation('#/compose', docs, [], [])).toEqual({
      compose: true,
      params: {},
    });
    expect(parseLocation('#/compose/', docs, [], [])).toEqual({
      compose: true,
      params: {},
    });
    const location = parseLocation(
      '#/compose?src=https%3A%2F%2Fexample.com%2Fa%2Fb.tsx&lang=jsx',
      docs,
      [],
      []
    );
    expect(location).toEqual({
      compose: true,
      params: { src: 'https://example.com/a/b.tsx', lang: 'jsx' },
    });
    expect(parseLocation(formatLocation(location), docs, [], [])).toEqual(
      location
    );
    expect(formatLocation({ compose: true, params: {} })).toBe('#/compose');
  });

  it('leaves a query on other routes to their own parsing', () => {
    expect(parseLocation('#/compose-x', docs, [], [])).toEqual({
      home: true,
      missing: '#/compose-x',
    });
    expect(parseLocation('#/dev/divider/0', docs, [], [])).toMatchObject({
      mode: 'dev',
      page: 'divider',
    });
  });

  it('reads a gallery group from the hash and drops one it does not know', () => {
    const grouped = parseRoute('#/docs/gallery/Data%20display', docs);
    expect(grouped).toEqual({
      mode: 'docs',
      page: 'gallery',
      example: 0,
      group: 'Data display',
    });
    expect(formatRoute(grouped)).toBe('#/docs/gallery/Data%20display');
    expect(parseRoute('#/docs/gallery/Nope', docs)).toEqual({
      mode: 'docs',
      page: 'gallery',
      example: 0,
    });
  });

  it('reads primitive routes as parseRoute does', () => {
    expect(parseLocation('#/docs/divider', docs, ['deck'], [])).toEqual(
      parseRoute('#/docs/divider', docs)
    );
  });

  it('round-trips both kinds through formatLocation', () => {
    for (const location of [
      { app: 'deck', path: 'a/b' },
      { app: 'deck', path: '' },
      { mode: 'docs', page: 'divider', example: 0 } as const,
      { mode: 'dev', page: 'callout', example: 1 } as const,
      HOME,
    ]) {
      expect(
        parseLocation(formatLocation(location), docs, ['deck'], [])
      ).toEqual(location);
    }
  });
});

describe('useStudioRoute', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  it('remembers the primitive route while an app is open', () => {
    const { result } = renderHook(() => useStudioRoute(docs, ['deck'], []));
    act(() => result.current.navigate({ mode: 'docs', page: 'divider' }));
    act(() => result.current.openApp('deck', 'x/1'));

    expect(result.current.location).toEqual({ app: 'deck', path: 'x/1' });
    expect(window.location.hash).toBe('#/app/deck/x/1');
    expect(result.current.route).toMatchObject({
      mode: 'docs',
      page: 'divider',
    });

    act(() => result.current.navigate({ mode: 'dev' }));
    expect(result.current.location).toEqual({
      mode: 'dev',
      page: 'divider',
      example: 0,
    });
  });

  it('reads back the path it navigated to after the browser re-reads the hash', () => {
    const { result } = renderHook(() => useStudioRoute(docs, ['deck'], []));
    act(() => result.current.openApp('deck', 'my deck/2'));
    expect(window.location.hash).toBe('#/app/deck/my%20deck/2');
    expect(parseLocation(window.location.hash, docs, ['deck'], [])).toEqual(
      result.current.location
    );
  });

  it('starts on Home with the first primitive remembered, and goes home on request', () => {
    const { result } = renderHook(() => useStudioRoute(docs, ['deck'], []));
    expect(result.current.location).toEqual(HOME);
    expect(result.current.route).toEqual(first);

    act(() => result.current.navigate({ mode: 'docs', page: 'divider' }));
    expect(window.location.hash).toBe('#/docs/divider/0');
    act(() => result.current.goHome());
    expect(result.current.location).toEqual(HOME);
    expect(window.location.hash).toBe('#/home');
    expect(result.current.route).toMatchObject({
      mode: 'docs',
      page: 'divider',
    });
  });

  it('forgets a gallery group when navigating on from it', () => {
    window.location.hash = '#/docs/gallery/Data%20display';
    const { result } = renderHook(() => useStudioRoute(docs, [], []));
    expect(result.current.route.group).toBe('Data display');
    act(() => result.current.navigate({ page: 'callout' }));
    expect(window.location.hash).toBe('#/docs/callout/0');
    expect(result.current.route.group).toBeUndefined();
  });

  it('starts on the first primitive when the hash opens an app', () => {
    window.location.hash = '#/app/deck/a';
    const { result } = renderHook(() => useStudioRoute(docs, ['deck'], []));
    expect(result.current.location).toEqual({ app: 'deck', path: 'a' });
    expect(result.current.route).toEqual(first);
  });

  it('shows Home when the open app goes away, and the app again when it comes back', () => {
    window.location.hash = '#/app/deck/a';
    const length = window.history.length;
    const { result, rerender } = renderHook(
      ({ ids }) => useStudioRoute(docs, ids, []),
      { initialProps: { ids: ['deck'] } }
    );

    rerender({ ids: ['other'] });
    expect(result.current.location).toEqual({
      home: true,
      missing: '#/app/deck/a',
    });
    expect(window.location.hash).toBe('#/app/deck/a');

    rerender({ ids: ['deck'] });
    expect(result.current.location).toEqual({ app: 'deck', path: 'a' });
    expect(window.history.length).toBe(length);

    const fewer = describeRuntime(
      createIsomerRuntime<unknown, StyledRenderContext>({
        packs: [
          definePrimitivePack({ id: 'fewer', primitives: [callout, divider] }),
        ],
      })
    );
    const removed = renderHook(
      ({ current }) => useStudioRoute(current, [], []),
      {
        initialProps: { current: docs },
      }
    );
    act(() => removed.result.current.navigate({ page: 'health' }));
    removed.rerender({ current: fewer });
    expect(removed.result.current.location).toEqual(parseRoute('', fewer));
  });

  it('keeps naming a link to a missing primitive across updates, and opens it once it exists', () => {
    const withCalloutAndDivider = describeRuntime(
      createIsomerRuntime<unknown, StyledRenderContext>({
        packs: [
          definePrimitivePack({ id: 'two', primitives: [callout, divider] }),
        ],
      })
    );
    const withDivider = describeRuntime(
      createIsomerRuntime<unknown, StyledRenderContext>({
        packs: [definePrimitivePack({ id: 'one', primitives: [divider] })],
      })
    );
    window.location.hash = '#/docs/health/0';
    const { result, rerender } = renderHook(
      ({ current }) => useStudioRoute(current, [], []),
      { initialProps: { current: withCalloutAndDivider } }
    );
    expect(result.current.location).toMatchObject({
      missing: '#/docs/health/0',
    });

    rerender({ current: withDivider });
    expect(result.current.location).toMatchObject({
      page: 'divider',
      missing: '#/docs/health/0',
    });
    expect(window.location.hash).toBe('#/docs/health/0');

    rerender({ current: docs });
    expect(result.current.location).toEqual(
      parseRoute('#/docs/health/0', docs)
    );
  });

  it('keeps the location object when nothing it names changed', () => {
    window.location.hash = '#/app/deck/a';
    const { result, rerender } = renderHook(
      ({ ids }) => useStudioRoute(docs, ids, []),
      { initialProps: { ids: ['deck'] } }
    );
    const before = result.current.location;
    rerender({ ids: ['deck'] });
    rerender({ ids: ['deck', 'other'] });
    expect(result.current.location).toBe(before);
  });

  it('keeps the last dev route while docs, an app or Home shows', () => {
    window.location.hash = '#/dev/divider/0';
    const { result } = renderHook(() => useStudioRoute(docs, ['deck'], []));
    const dev = result.current.location;
    expect(result.current.devRoute).toBe(dev);

    act(() => result.current.navigate({ mode: 'docs', page: 'callout' }));
    act(() => result.current.openApp('deck'));
    act(() => result.current.goHome());
    expect(result.current.devRoute).toBe(dev);
  });

  it('keeps what the composer wrote, and takes a link only when it names something else', () => {
    const { result } = renderHook(() => useStudioRoute(docs, [], []));
    expect(result.current.composeParams).toBeUndefined();

    act(() => result.current.openComposer({ code: 'a' }));
    const opened = result.current.composeParams;
    expect(opened).toEqual({ code: 'a' });
    act(() => result.current.openComposer({ code: 'a' }));
    expect(result.current.composeParams).toBe(opened);

    act(() => result.current.replaceComposer({ code: 'b', lang: 'json' }));
    expect(window.location.hash).toBe('#/compose?code=b&lang=json');
    act(() => result.current.goHome());
    act(() => result.current.replaceComposer({}));
    expect(result.current.composeParams).toEqual({});
    expect(window.location.hash).toBe('#/home');

    act(() => result.current.openComposer({ code: 'a' }));
    expect(result.current.composeParams).toEqual({ code: 'a' });
  });
});
