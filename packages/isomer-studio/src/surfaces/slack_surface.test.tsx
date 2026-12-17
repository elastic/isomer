/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import type { SlackBlock } from '@elastic/isomer-sdk/slack';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SlackSurface } from './slack_surface';

describe('SlackSurface', () => {
  it('draws rich-text tag elements', () => {
    const blocks: SlackBlock[] = [
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [
              { type: 'tag', text: 'High', color: 'orange' },
              { type: 'text', text: ' ' },
              { type: 'tag', text: 'Open', color: 'blue' },
            ],
          },
        ],
      },
    ];
    render(
      <EuiProvider colorMode="light">
        <SlackSurface blocks={blocks} />
      </EuiProvider>
    );

    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
  });
});
