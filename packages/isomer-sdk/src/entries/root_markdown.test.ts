/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { definePrimitive, md, type PrimitiveNode, z } from './index';
import { md as markdownEntryMd, serializeMarkdown } from './markdown';

describe('md from the root entry', () => {
  it('is the builder ./markdown exports', () => {
    expect(md).toBe(markdownEntryMd);
  });

  it('builds a primitive from the root entry alone', () => {
    const schema = z.object({ type: z.literal('note'), text: z.string() });
    const note = definePrimitive({
      type: 'note',
      schema,
      catalog: {
        type: 'note',
        purpose: 'Say one thing.',
        useWhen: ['One sentence answers.'],
        avoidWhen: ['There is more to say.'],
        example: { type: 'note', text: 'Hello' },
      },
      examples: [{ type: 'note', text: 'Hello' }],
      renderers: {
        react: (node: z.infer<typeof schema> & PrimitiveNode) => node.text,
        text: (node) => node.text,
        markdown: (node) => md.paragraph(md.strong(node.text)),
      },
    });
    const content = note.renderers.markdown(
      { type: 'note', text: 'Hi *there*' },
      {} as never
    );
    expect(serializeMarkdown(content)).toBe('**Hi \\*there\\***');
  });
});
