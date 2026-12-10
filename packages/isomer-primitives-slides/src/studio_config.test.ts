/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import type { StudioTheme } from '@elastic/isomer-studio';

import { slidesStudio } from '../studio/slides_studio';
import { slideDeckFrame, slidesPack } from '.';

import { example as frameExample } from './primitives/slide_frame/examples';
import { example as headingExample } from './primitives/slide_heading/examples';

const { previewExample } = slidesStudio;
const runtime = createIsomerRuntime({
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
});

/** One example as the Studio shows it: through the preset's `previewExample`, at `theme`. */
const preview = (node: PrimitiveNode, theme: StudioTheme): Composition => {
  const composition = previewExample?.(node);
  if (!composition) {
    throw new Error(`The slides preset previews ${node.type}.`);
  }
  return { ...composition, theme };
};

describe('the slides Studio preset', () => {
  it('brings the pack and its deck frame', () => {
    expect(slidesStudio.packs).toEqual([slidesPack]);
    expect(slidesStudio.frames).toEqual({ slide: slideDeckFrame });
  });

  it('previews a slideHeading example as one valid slide that every surface renders', () => {
    const composition = preview(headingExample, 'dark');

    expect(runtime.validate(composition).errors).toEqual([]);
    expect(composition.theme).toBe('dark');
    expect(composition.body.map(({ type }) => type)).toEqual(['slideFrame']);

    const { surfaces } = runtime;
    const { title } = headingExample;
    expect(surfaces.html.render(composition).html).toContain(title);
    expect(surfaces.markdown.render(composition)).toContain(title);
    expect(surfaces.text.render(composition).toLowerCase()).toContain(
      title.toLowerCase()
    );
    expect(JSON.stringify(surfaces.slack.render(composition).blocks)).toContain(
      title
    );
    expect(surfaces.snapshot.render(composition).html).toContain(title);
  });

  it('passes a slideFrame example through without a second frame', () => {
    const composition = preview(frameExample, 'light');

    expect(composition.body).toEqual([frameExample]);
    expect(runtime.validate(composition).errors).toEqual([]);
  });

  it('leaves a node of another pack to the next preset', () => {
    expect(previewExample?.({ type: 'xyChart' })).toBeUndefined();
  });
});
