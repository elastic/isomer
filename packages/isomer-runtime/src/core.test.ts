/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('react-dom/server', () => {
  throw new Error('react-dom/server loaded');
});

describe('@elastic/isomer-runtime/core', () => {
  it('validates, authors, and renders without loading react-dom/server', async () => {
    const { definePrimitive, definePrimitivePack } =
      await import('@elastic/isomer-sdk');
    const { md } = await import('@elastic/isomer-sdk/markdown');
    const { z } = await import('zod');
    const { createCoreIsomerRuntime } = await import('./core');
    const note = definePrimitive<{ type: 'note'; text: string }>({
      type: 'note',
      catalog: {
        type: 'note',
        purpose: 'Render a note.',
        useWhen: ['A host needs a text node.'],
        avoidWhen: ['Never.'],
        example: { type: 'note', text: 'Hi' },
      },
      examples: [{ type: 'note', text: 'Hi' }],
      schema: z.object({ type: z.literal('note'), text: z.string() }),
      renderers: {
        react: (node) => node.text,
        text: (node) => node.text,
        markdown: (node) => md.paragraph(node.text),
        slack: (node) => ({
          type: 'section',
          text: { type: 'mrkdwn', text: node.text },
        }),
      },
    });
    const runtime = createCoreIsomerRuntime({
      packs: [definePrimitivePack({ id: 'test.core', primitives: [note] })],
    });
    const composition = {
      type: 'composition' as const,
      body: [{ type: 'note', text: 'Hi' }],
    };

    expect(runtime.validate(composition).valid).toBe(true);
    expect(runtime.getAuthoringContext().primitives).toHaveLength(1);
    expect(runtime.getCapabilities().surfaces).toEqual([
      'react',
      'text',
      'markdown',
      'slack',
    ]);
    expect(runtime.surfaces.text.render(composition)).toBe('Hi');
    expect(runtime.surfaces.slack.render(composition).text).toBe('Hi');
  });

  it.each(['./index', './html', './snapshot'])(
    'is what the %s entry is not',
    async (entry) => {
      await expect(import(entry)).rejects.toThrow(/mocking a module/);
    }
  );
});
