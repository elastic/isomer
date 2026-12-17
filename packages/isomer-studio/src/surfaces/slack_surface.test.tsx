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

  it("draws headers at Slack's sizes: level 1 larger, the rest body-sized", () => {
    const header = (text: string, level?: 1 | 2 | 3 | 4): SlackBlock => ({
      type: 'header',
      text: { type: 'plain_text', text },
      ...(level && { level }),
    });
    render(
      <EuiProvider colorMode="light">
        <SlackSurface
          blocks={[
            header('One', 1),
            header('Two', 2),
            header('Three', 3),
            header('Plain'),
          ]}
        />
      </EuiProvider>
    );
    const heading = (name: string) => screen.getByRole('heading', { name });

    expect(heading('One')).toHaveStyle({ fontSize: '18px', fontWeight: '900' });
    expect(heading('Two')).toHaveStyle({ fontSize: '15px', fontWeight: '900' });
    expect(heading('Three')).toHaveStyle({
      fontSize: '15px',
      fontWeight: '700',
    });
    expect(heading('Plain')).toHaveStyle({ fontSize: '15px' });
  });
});
