/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment jsdom

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act as testUtilsAct } from 'react-dom/test-utils';
import { gridExamples } from '@elastic/isomer-primitives-charts/schema';
import { slideDeckPrimitives } from '@elastic/isomer-primitives-slides';
import type { IsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import {
  charts,
  chartsOptions,
  fenced,
  flattenedGrids,
  sampler,
  slideAnswers,
  slides,
  slidesOptions,
} from './corpus';
import { drawableStates, type ReplayOptions } from './replay';

const { act = testUtilsAct } = React as { act?: typeof testUtilsAct };

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

interface Remounts {
  readonly states: number;
  /** Elements present after one step and gone after the next, summed over steps. */
  readonly removed: number;
  /** Steps after which the wrapper `section` was a new element. */
  readonly sectionReplaced: number;
  /** Elements on the page after the last state. */
  readonly elements: number;
}

/** Renders each state into one root, as a host re-rendering on each chunk would. */
const measure = (
  runtime: Pick<IsomerRuntime, 'surfaces'>,
  states: readonly Record<string, unknown>[],
  options: Record<string, unknown>
): Remounts => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let previous: Element[] = [];
  let section: Element | null = null;
  let removed = 0;
  let sectionReplaced = 0;
  states.forEach((state, index) => {
    act(() => {
      root.render(
        runtime.surfaces.react.render(
          state as unknown as Composition,
          options
        ) as React.ReactElement
      );
    });
    removed += previous.filter((element) => !element.isConnected).length;
    const next = container.querySelector('section');
    if (index > 0 && next !== section) {
      sectionReplaced += 1;
    }
    section = next;
    previous = [...container.querySelectorAll('*')];
  });
  act(() => root.unmount());
  container.remove();
  return {
    states: states.length,
    removed,
    sectionReplaced,
    elements: previous.length,
  };
};

const sum = (results: readonly Remounts[]): Remounts => ({
  states: results.reduce((total, r) => total + r.states, 0),
  removed: results.reduce((total, r) => total + r.removed, 0),
  sectionReplaced: results.reduce((total, r) => total + r.sectionReplaced, 0),
  elements: results.reduce((total, r) => total + r.elements, 0),
});

const run = (
  runtime: Pick<IsomerRuntime, 'surfaces'>,
  options: Omit<ReplayOptions, 'wholeCheck'>,
  answers: readonly string[],
  nested: boolean,
  render: Record<string, unknown>
) =>
  sum(
    answers.map((answer) =>
      measure(runtime, drawableStates(answer, { ...options, nested }), render)
    )
  );

const command = slideDeckPrimitives.find(({ type }) => type === 'slideCommand')!
  .examples[0] as PrimitiveNode;

// A slide whose `slideCommand` turns on the copy enhancement's script.
const withCommand = (() => {
  const [, answer] = slideAnswers.find(([name]) => name === 'metrics.0.txt')!;
  const composition = JSON.parse(
    answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)
  ) as Composition;
  const [frame] = composition.body as unknown as [{ body: PrimitiveNode[] }];
  return fenced({
    ...composition,
    body: [{ ...frame, body: [frame.body[0]!, command, frame.body[1]!] }],
  } as unknown as Composition);
})();

const slideTexts = slideAnswers.map(([, answer]) => answer);
const chartsTopLevel = [sampler, ...flattenedGrids].map(({ composition }) =>
  fenced(composition)
);
const gridTexts = gridExamples.map(({ name, node }) =>
  fenced({ type: 'view', title: name, body: [node as PrimitiveNode] })
);
const wrapper = { wrapper: true };
const scripted = { wrapper: true, enhancements: true };

const SCRIPTED = 'slide with `slideCommand`, one level down, every enhancement';

const scenarios: [string, () => Remounts][] = [
  [
    'charts, top level, wrapper',
    () => run(charts, chartsOptions, chartsTopLevel, false, wrapper),
  ],
  [
    'charts grid, one level down, wrapper',
    () => run(charts, chartsOptions, gridTexts, true, wrapper),
  ],
  [
    'slides corpus, one level down, wrapper',
    () => run(slides, slidesOptions, slideTexts, true, wrapper),
  ],
  [
    'slides corpus, one level down, every enhancement',
    () => run(slides, slidesOptions, slideTexts, true, scripted),
  ],
  [
    'slide with `slideCommand`, one level down, wrapper',
    () => run(slides, slidesOptions, [withCommand], true, wrapper),
  ],
  [SCRIPTED, () => run(slides, slidesOptions, [withCommand], true, scripted)],
];

describe('remounts while a composition streams (#680, #681)', () => {
  const results = new Map(
    scenarios.map(([name, measured]) => [name, measured()])
  );

  it('writes the results', async () => {
    const table = [
      '# Remounts while a composition streams (#680)',
      '',
      'Generated by `remount.test.ts` in jsdom. Each drawable state is rendered into one React root through `surfaces.react.render`; closed nodes keep one object across states, and the open container is a new object each state.',
      '',
      '| Scenario | States rendered | Elements removed between states | Steps that replaced the wrapper `section` | Elements drawn at the end |',
      '| --- | ---: | ---: | ---: | ---: |',
      ...[...results].map(
        ([name, r]) =>
          `| ${name} | ${r.states} | ${r.removed} | ${r.sectionReplaced} | ${r.elements} |`
      ),
      '',
    ].join('\n');
    await expect(table).toMatchFileSnapshot('./remount.md');
  });

  it('keeps drawn content mounted unless an enhancement script is keyed to the composition', () => {
    for (const [name, r] of results) {
      expect(r.states, name).toBeGreaterThan(0);
      expect(r.elements, name).toBeGreaterThan(r.states);
      if (name === SCRIPTED) {
        expect(r.sectionReplaced, name).toBe(r.states - 1);
        expect(r.removed, name).toBeGreaterThan(0);
      } else {
        expect(r, name).toMatchObject({ removed: 0, sectionReplaced: 0 });
      }
    }
  });
});
