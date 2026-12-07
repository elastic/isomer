/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { slackBlockKitBuilderUrl } from './block_kit_builder';
import type { SlackBlock } from './blocks';
import { pie } from './data_visualization.fixtures';

describe('slackBlockKitBuilderUrl', () => {
  it('carries the blocks in the fragment, intact through characters a URL treats specially', () => {
    const blocks: SlackBlock[] = [
      {
        type: 'header',
        text: { type: 'plain_text', text: '#1 & 50% · Ünïcødé ✓' },
      },
      pie({ title: 'a?b=c#d' }),
    ];
    const url = new URL(slackBlockKitBuilderUrl(blocks));

    expect(`${url.origin}${url.pathname}`).toBe(
      'https://app.slack.com/block-kit-builder'
    );
    expect(url.search).toBe('');
    expect(JSON.parse(decodeURIComponent(url.hash.slice(1)))).toEqual({
      blocks,
    });
  });
});
