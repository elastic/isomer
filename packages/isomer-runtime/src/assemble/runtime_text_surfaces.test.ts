/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { definePrimitive, definePrimitivePack, z } from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import { describe, expect, it } from 'vitest';

import { createIsomerRuntime } from './index';
import {
  boldPrimitive,
  notePrimitive,
  packOf,
  view,
  wrapPrimitive,
} from './runtime.fixtures';

describe('createIsomerRuntime', () => {
  it('leaves out the title and subtitle on text, markdown, and slack when heading is false', () => {
    const runtime = createIsomerRuntime({ packs: [packOf(notePrimitive)] });
    const spec = {
      ...view('Runtime owned'),
      title: 'Checkout',
      subtitle: 'last 15m',
    };

    expect(runtime.surfaces.text.render(spec, { heading: false })).toBe(
      'Runtime owned'
    );
    expect(runtime.surfaces.markdown.render(spec, { heading: false })).toBe(
      'Runtime owned'
    );
    expect(runtime.surfaces.slack.render(spec, { heading: false })).toEqual({
      text: 'Runtime owned',
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: 'Runtime owned' } },
      ],
      assets: [],
    });
  });

  it('hands the markdown baseUrl to renderers on render and renderNode', () => {
    const baseLink = definePrimitive<{ type: 'baseLink' }>({
      type: 'baseLink',
      catalog: {
        type: 'baseLink',
        purpose: 'Echo the base.',
        useWhen: [],
        avoidWhen: [],
        example: { type: 'baseLink' },
      },
      examples: [],
      schema: z.object({ type: z.literal('baseLink') }),
      renderers: {
        react: () => null,
        text: () => '',
        markdown: (_node, { baseUrl }) =>
          baseUrl === undefined ? [] : md.paragraph(md.link('home', baseUrl)),
      },
    });
    const runtime = createIsomerRuntime({ packs: [packOf(baseLink)] });
    const node = { type: 'baseLink' as const };
    const baseUrl = 'https://kibana.example/s/team';

    expect(
      runtime.surfaces.markdown.render(
        { type: 'view', body: [node] },
        { baseUrl }
      )
    ).toBe('[home](https://kibana.example/s/team)');
    expect(runtime.surfaces.markdown.renderNode(node, { baseUrl })).toBe(
      '[home](https://kibana.example/s/team)'
    );
    expect(runtime.surfaces.markdown.renderNode(node)).toBe('');
  });

  it("uploads a pack's picture types as Slack images rather than markdown", () => {
    // A chart cannot be drawn in Block Kit, so with a collector present the
    // dispatcher swaps it for an image block and an upload request. Only the
    // pack knows which of its types are pictures, so a runtime that failed to
    // carry the declaration through would silently degrade every chart posted
    // to Slack into a markdown approximation.
    const runtime = createIsomerRuntime({
      packs: [
        definePrimitivePack({
          id: 'test.pictures',
          surfaces: [],
          primitives: [notePrimitive],
          slackAssetTypes: ['note'],
        }),
      ],
    });

    const result = runtime.surfaces.slack.render(view('Drawn'), {
      collectAssets: true,
    });

    expect(result.assets).toHaveLength(1);
    expect(result.blocks).toContainEqual(
      expect.objectContaining({ type: 'image' })
    );
  });

  it('collects a picture inside another pack’s container that has no slack renderer', () => {
    const columns = definePrimitive({
      ...wrapPrimitive,
      renderers: {
        ...wrapPrimitive.renderers,
        markdown: (node, { scope }) =>
          node.items.map((item) => scope.renderMarkdownContent(item)),
      },
    });
    const runtime = createIsomerRuntime({
      packs: [
        packOf(columns),
        definePrimitivePack({
          id: 'test.pictures',
          surfaces: [],
          primitives: [notePrimitive],
          slackAssetTypes: ['note'],
        }),
      ],
    });
    const node = { type: 'note' as const, text: 'Drawn' };
    const spec = {
      type: 'view' as const,
      body: [{ type: 'wrap' as const, items: [node] }],
    };

    const { assets, blocks } = runtime.surfaces.slack.render(spec, {
      collectAssets: true,
    });
    expect(assets).toEqual([expect.objectContaining({ ref: 'asset-0', node })]);
    expect(blocks).toEqual([
      { type: 'image', alt_text: 'Drawn', slack_file: { ref: 'asset-0' } },
    ]);
    expect(runtime.surfaces.slack.render(spec).assets).toEqual([]);
  });

  it('renders a single node to Slack in the same shape as a composition', () => {
    const runtime = createIsomerRuntime({
      packs: [
        definePrimitivePack({
          id: 'test.pictures',
          surfaces: [],
          primitives: [notePrimitive],
          slackAssetTypes: ['note'],
        }),
      ],
    });
    const node = { type: 'note' as const, text: 'Drawn' };

    const degraded = runtime.surfaces.slack.renderNode(node);
    expect(degraded).toEqual({
      text: 'Drawn',
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Drawn' } }],
      assets: [],
    });

    const uploaded = runtime.surfaces.slack.renderNode(node, {
      collectAssets: true,
      text: 'A chart',
    });
    expect(uploaded.text).toBe('A chart');
    expect(uploaded.assets).toEqual([
      expect.objectContaining({ ref: 'asset-0', node }),
    ]);
    expect(uploaded.blocks).toEqual([
      expect.objectContaining({ type: 'image' }),
    ]);
  });

  it('allows a pack to declare slack without every primitive implementing it', () => {
    // Slack degrades through the markdown fallback, so declaring it is not a
    // promise that every primitive has a native renderer.
    expect(() =>
      definePrimitivePack({
        id: 'test.slack',
        surfaces: ['slack'],
        primitives: [notePrimitive, boldPrimitive],
      })
    ).not.toThrow();
  });
});
