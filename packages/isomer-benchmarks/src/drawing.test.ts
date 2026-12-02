/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { createDrawingTracker } from './drawing';

const EmptyChart = () => null;

describe('createDrawingTracker', () => {
  it.each(
    [
      null,
      undefined,
      false,
      true,
      '',
      [],
      [null, '', []],
      React.createElement(React.Fragment, null, []),
      React.createElement(EmptyChart),
    ].map((drawing) => ({ drawing }))
  )('rejects empty rendered content %#', ({ drawing }) => {
    const tracker = createDrawingTracker(React);
    const result = tracker.inspect(
      renderToStaticMarkup(
        React.createElement('div', null, tracker.wrap('chart', drawing))
      )
    );
    expect(result.html).toBe('<div></div>');
    expect([...result.attempted]).toEqual(['chart']);
    expect([...result.drawn]).toEqual([]);
  });
  it.each(
    [
      0,
      'chart',
      ['chart'],
      React.createElement('svg'),
      React.createElement(React.Fragment, null, 'chart'),
    ].map((drawing) => ({ drawing }))
  )('preserves the engine markup and counts it %#', ({ drawing }) => {
    const tracker = createDrawingTracker(React);
    const expected = renderToStaticMarkup(
      React.createElement('div', null, drawing)
    );
    const result = tracker.inspect(
      renderToStaticMarkup(
        React.createElement('div', null, tracker.wrap('chart', drawing))
      )
    );
    expect(result.html).toBe(expected);
    expect([...result.drawn]).toEqual(['chart']);
    expect(result.html).not.toContain('data-isomer-bench-probe');
  });
  it('observes bigint output according to the host React version', () => {
    const tracker = createDrawingTracker(React);
    const html = renderToStaticMarkup(
      React.createElement('div', null, tracker.wrap('chart', BigInt(42)))
    );
    const { drawn } = tracker.inspect(html);
    expect(drawn.has('chart')).toBe(Number(React.version.split('.')[0]) >= 19);
  });
  it('recognizes cached markers after many independent snapshots', () => {
    const tracker = createDrawingTracker(React);
    const cached = renderToStaticMarkup(
      tracker.wrap('cached-🌟', React.createElement('svg'))
    );
    for (let index = 0; index < 1000; index++) {
      const html = renderToStaticMarkup(
        tracker.wrap(`chart-${index}`, React.createElement('svg'))
      );
      expect(tracker.inspect(html).drawn.has(`chart-${index}`)).toBe(true);
    }
    expect([...tracker.inspect(cached).drawn]).toEqual(['cached-🌟']);
  });

  it('preserves context and renders a component once', () => {
    const context = React.createContext('missing');
    let renders = 0;
    const Chart = () => {
      renders++;
      return React.createElement('b', null, React.useContext(context));
    };
    const tracker = createDrawingTracker(React);
    const html = renderToStaticMarkup(
      React.createElement(
        context.Provider,
        { value: 'provided' },
        tracker.wrap('chart', React.createElement(Chart))
      )
    );
    const result = tracker.inspect(html);
    expect(renders).toBe(1);
    expect(result.html).toBe('<b>provided</b>');
    expect(result.drawn.has('chart')).toBe(true);
  });
});
