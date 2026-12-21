/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, waitFor } from '@testing-library/react';

import { setUpPreviewHarness } from '../fixtures/preview_harness';

import { MarkdownSurface } from './text_surfaces';

setUpPreviewHarness();

describe('MarkdownSurface', () => {
  it('demotes a top-level heading, including one from new Markdown', async () => {
    const { container, rerender } = render(
      <MarkdownSurface markdown={'# First\n\n## Second'} />
    );
    const title = () => container.querySelector('h1');
    expect(title()).toHaveAttribute('aria-level', '2');
    expect(container.querySelector('h2')).not.toHaveAttribute('aria-level');

    rerender(<MarkdownSurface markdown={'Intro\n\n# Later'} />);
    await waitFor(() => expect(title()).toHaveTextContent('Later'));
    await waitFor(() => expect(title()).toHaveAttribute('aria-level', '2'));
  });
});
