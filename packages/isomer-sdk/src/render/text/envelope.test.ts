/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { PrimitiveNode } from '../../define/primitive_module';
import {
  type MarkdownNode,
  markdownPrimitive,
} from '../../testing/sdk.fixtures';
import { createPrimitiveDispatcher } from '../primitive_dispatch';

import { renderTextEnvelope, type TextEnvelopeDispatcher } from './envelope';

interface NoteNode extends PrimitiveNode {
  type: 'note';
  body: string;
}

const dispatcher: TextEnvelopeDispatcher<NoteNode> = {
  renderText: (node) => node.body,
};

describe('renderTextEnvelope', () => {
  it('uppercases the title, keeps the subtitle, and joins nodes with blank lines', () => {
    expect(
      renderTextEnvelope(
        {
          type: 'composition',
          title: 'Checkout',
          subtitle: 'last 15m',
          body: [
            { type: 'note', body: 'one' },
            { type: 'note', body: 'two' },
          ],
        },
        dispatcher
      )
    ).toBe('CHECKOUT\n\nlast 15m\n\none\n\ntwo');
  });

  it('omits an absent title and subtitle and drops empty node output', () => {
    expect(
      renderTextEnvelope(
        {
          type: 'composition',
          body: [
            { type: 'note', body: 'one' },
            { type: 'note', body: '' },
            { type: 'note', body: 'two' },
          ],
        },
        dispatcher
      )
    ).toBe('one\n\ntwo');
  });

  it('leaves out the title and subtitle when heading is false', () => {
    expect(
      renderTextEnvelope(
        {
          type: 'composition',
          title: 'Checkout',
          subtitle: 'last 15m',
          body: [{ type: 'note', body: 'one' }],
        },
        dispatcher,
        { heading: false }
      )
    ).toBe('one');
  });

  it('writes a markdown node as plain text, without its marks', () => {
    expect(
      renderTextEnvelope(
        {
          type: 'composition',
          title: 'T',
          body: [
            {
              type: 'markdown',
              text: '**bold** and _it_ and [a link](https://x.co)',
            },
          ],
        },
        createPrimitiveDispatcher<MarkdownNode>([markdownPrimitive])
      )
    ).toBe('T\n\nbold and it and a link (https://x.co)');
  });
});
