/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { SlackAssetCollector } from './assets';
import type {
  SlackBlock,
  SlackDataTableBlock,
  SlackImageBlock,
  SlackSectionBlock,
  SlackTableBlock,
} from './blocks';
import { slackContainer } from './container';
import { line, pie } from './data_visualization.fixtures';
import { renderSlackEnvelope, type SlackEnvelopeOptions } from './envelope';
import {
  capBlocksPerMessage,
  slackFallbackOf,
  slackWithFallback,
  withNativeFallback,
} from './fallback';
import { fitBlock } from './fit_blocks';
import { isUnmodeledSlackBlock, unmodeledSlackBlock } from './unmodeled';

const carousel = (label: string) =>
  unmodeledSlackBlock({
    type: 'carousel',
    elements: [{ type: 'card', label }],
  });

describe("slackWithFallback and Isomer's rule for a block's type", () => {
  it('swaps in the fallback past the count per message', () => {
    const block = slackWithFallback(pie(), [section('as text')]);
    expect(capBlocksPerMessage([block, block, block], fitBlock)).toEqual([
      block,
      block,
      section('as text'),
    ]);
  });

  it('passes an unmodeled block of a type with no rule through', () => {
    const block = slackWithFallback(carousel('A'), [section('as text')]);
    const [container] = slackContainer('Panel', [block]);
    expect(container).toMatchObject({ child_blocks: [carousel('A')] });
    expect(capBlocksPerMessage([block, block], fitBlock)).toEqual([
      block,
      block,
    ]);
  });
});

const section = (text: string): SlackSectionBlock => ({
  type: 'section',
  text: { type: 'mrkdwn', text },
});

const table = (rows: SlackTableBlock['rows']): SlackTableBlock => ({
  type: 'table',
  rows,
});

describe('slackWithFallback', () => {
  it('keeps the fallback out of the JSON, and through fitting', () => {
    const block = slackWithFallback(section('Fits'), [section('as text')]);
    expect(JSON.parse(JSON.stringify(block))).toEqual(section('Fits'));
    const [fitted] = fitBlock(block);
    expect(slackFallbackOf(fitted!)).toEqual([section('as text')]);
  });

  it('swaps in the fallback of any block type past a limit fitting cannot meet', () => {
    expect(
      fitBlock(slackWithFallback(table([]), [section('No rows')]))
    ).toEqual([section('No rows')]);
    expect(fitBlock(table([]))).toEqual([table([])]);
  });

  it('leaves a block of a type with no rule in a container', () => {
    const block = slackWithFallback(section('Kept'), [section('as text')]);
    const [container] = slackContainer('Panel', [block]);
    expect(container).toMatchObject({ child_blocks: [section('Kept')] });
  });
});

describe('renderSlackEnvelope with nativeBlocks: false', () => {
  // Widened, since a literal type Isomer models does not compile.
  const wrappedContainer: string = 'container';
  const picture = (ref: string): SlackImageBlock => ({
    type: 'image',
    alt_text: 'alt',
    slack_file: { ref },
  });
  // The one body node renders `blocks`, each built with the collector when there is one.
  const render = (
    blocks: (collector?: SlackAssetCollector) => SlackBlock[],
    options: SlackEnvelopeOptions = {}
  ) =>
    renderSlackEnvelope(
      { type: 'view', body: [{ type: 'n' }] },
      {
        renderText: () => 'n',
        renderMarkdown: () => 'n',
        renderSlack: (_node, collector) => blocks(collector),
      },
      { heading: false, ...options }
    );

  it('replaces a top-level block that carries a fallback', () => {
    const chart = () => [slackWithFallback(pie(), [section('as text')])];
    expect(render(chart).blocks).toEqual([pie()]);
    expect(render(chart, { nativeBlocks: false }).blocks).toEqual([
      section('as text'),
    ]);
  });

  it('returns no block, at any depth, that still carries its fallback', () => {
    const nested = () => [
      ...slackContainer('Panel', [
        slackWithFallback(section('Kept'), [section('as text')]),
      ]),
      unmodeledSlackBlock({
        type: wrappedContainer,
        child_blocks: [slackWithFallback(carousel('A'), [section('as text')])],
      }),
    ];
    const [panel, wrapped] = render(nested).blocks;
    expect(panel).toEqual({
      type: 'container',
      title: { type: 'plain_text', text: 'Panel', emoji: true },
      child_blocks: [section('Kept')],
    });
    expect(wrapped).toEqual(
      unmodeledSlackBlock({
        type: wrappedContainer,
        child_blocks: [carousel('A')],
      })
    );
  });

  it('replaces one nested in a container', () => {
    const nested = () =>
      slackContainer('Panel', [
        slackWithFallback(carousel('A'), [section('as text')]),
      ]);
    expect(render(nested).blocks).toMatchObject([
      { type: 'container', child_blocks: [carousel('A')] },
    ]);
    expect(render(nested, { nativeBlocks: false }).blocks).toMatchObject([
      { type: 'container', child_blocks: [section('as text')] },
    ]);
  });

  it('replaces one in a container from unmodeledSlackBlock, keeping its mark', () => {
    const wrapped = () => [
      unmodeledSlackBlock({
        type: wrappedContainer,
        child_blocks: [slackWithFallback(carousel('A'), [section('as text')])],
      }),
    ];
    const [block] = render(wrapped, { nativeBlocks: false }).blocks;
    expect(block).toMatchObject({ child_blocks: [section('as text')] });
    expect(isUnmodeledSlackBlock(block)).toBe(true);
  });

  it('lists the upload of a picture fallback in a wrapped container', () => {
    const wrapped = (collector?: SlackAssetCollector) => [
      unmodeledSlackBlock({
        type: wrappedContainer,
        child_blocks: [
          slackWithFallback(carousel('A'), [
            picture(collector!.allocate({ type: 'n' }, 'alt')),
          ]),
        ],
      }),
    ];
    const fallen = render(wrapped, {
      collectAssets: true,
      nativeBlocks: false,
    });
    expect(fallen.blocks).toMatchObject([
      { child_blocks: [picture('asset-0')] },
    ]);
    expect(fallen.assets).toEqual([
      expect.objectContaining({ ref: 'asset-0' }),
    ]);
  });

  it('holds what nativeBlocks: false posts in withoutNativeBlocks, from one render', () => {
    const charted = (collector?: SlackAssetCollector) => [
      section('Intro'),
      ...slackContainer('Panel', [
        slackWithFallback(carousel('A'), [section('as text')]),
      ]),
      slackWithFallback(pie(), [
        picture(collector!.allocate({ type: 'n' }, 'alt')),
      ]),
    ];
    let renders = 0;
    const counted = (collector?: SlackAssetCollector) => {
      renders += 1;
      return charted(collector);
    };
    const { withoutNativeBlocks } = render(counted, { collectAssets: true });
    expect(renders).toBe(1);
    const { blocks, assets } = render(charted, {
      collectAssets: true,
      nativeBlocks: false,
    });
    expect(withoutNativeBlocks).toEqual({ blocks, assets });
    expect(assets).toEqual([expect.objectContaining({ ref: 'asset-0' })]);
  });

  it('holds withoutNativeBlocks for a one-field section that carries a fallback', () => {
    const fielded = (): SlackBlock[] => [
      slackWithFallback(
        { type: 'section', fields: [{ type: 'mrkdwn', text: 'A' }] },
        [section('as text')]
      ),
    ];
    const { blocks } = render(fielded, { nativeBlocks: false });
    expect(render(fielded).withoutNativeBlocks).toEqual({ blocks, assets: [] });
  });

  it('leaves withoutNativeBlocks out when no posted block carries a fallback', () => {
    const plain = () => [section('Kept'), carousel('A')];
    expect(render(plain)).not.toHaveProperty('withoutNativeBlocks');
    const chart = () => [slackWithFallback(pie(), [section('as text')])];
    expect(render(chart, { nativeBlocks: false })).not.toHaveProperty(
      'withoutNativeBlocks'
    );
    const stoodDown = () =>
      slackContainer('Panel', [slackWithFallback(pie(), [section('as text')])]);
    expect(render(stoodDown)).not.toHaveProperty('withoutNativeBlocks');
  });

  it('leaves withoutNativeBlocks out when fitting stands a chart down past a limit', () => {
    const labelled = () => [
      slackWithFallback(
        line(
          ['a', 'b'],
          [{ name: 'checkout-service-eu-west-1', values: [1, 2] }]
        ),
        [section('as text')]
      ),
    ];
    const result = render(labelled);
    expect(result.blocks).toEqual([section('as text')]);
    expect(result).not.toHaveProperty('withoutNativeBlocks');
  });

  it('holds withoutNativeBlocks past dataVisualizationsPerMessage only while a chart that carries a fallback is posted', () => {
    const carried = slackWithFallback(pie(), [section('as text')]);
    const capped = () => [pie(), pie(), carried];
    const posted = [pie(), pie(), section('as text')];
    expect(render(capped).blocks).toEqual(posted);
    expect(render(capped)).not.toHaveProperty('withoutNativeBlocks');
    const charted = () => [carried, carried, carried];
    const { blocks, withoutNativeBlocks } = render(charted);
    expect(blocks).toEqual(posted);
    expect(withoutNativeBlocks?.blocks).toEqual(
      render(charted, { nativeBlocks: false }).blocks
    );
  });

  it('leaves withoutNativeBlocks out when a data_table stands down past the cell budget', () => {
    const sized = (chars: number): SlackDataTableBlock => ({
      type: 'data_table',
      caption: 'Errors',
      rows: [
        [{ type: 'raw_text', text: 'H' }],
        [{ type: 'raw_text', text: 'x'.repeat(chars - 1) }],
      ],
    });
    const tabled = () => [
      sized(9_990),
      slackWithFallback(sized(10_100), [section('as text')]),
    ];
    const result = render(tabled);
    expect(result.blocks).toEqual([sized(9_990), section('as text')]);
    expect(result).not.toHaveProperty('withoutNativeBlocks');
  });

  it('holds withoutNativeBlocks for a nativeFallback none node whose chart stood down, while its other blocks still post', () => {
    const node = () =>
      withNativeFallback(
        [
          slackWithFallback(
            line(['a'], [{ name: 'checkout-service-eu-west-1', values: [1] }]),
            [section('as text')]
          ),
          table([[{ type: 'raw_text', text: 'x'.repeat(10_001) }]]),
        ],
        'none'
      ) as SlackBlock[];
    const { blocks, withoutNativeBlocks } = render(node);
    expect(blocks).toMatchObject([{ type: 'rich_text' }]);
    expect(withoutNativeBlocks).toEqual({ blocks: [], assets: [] });
  });

  it.each([
    ['summary', [section('Kept')]],
    ['none', []],
  ] as const)(
    'applies nativeFallback %s inside a container the node builds',
    (kind, kept) => {
      const panel = () =>
        withNativeFallback(
          slackContainer('Panel', [
            section('Kept'),
            slackWithFallback(carousel('A'), [section('as text')]),
          ]),
          kind
        ) as SlackBlock[];
      expect(render(panel).blocks).toMatchObject([
        { type: 'container', child_blocks: [section('Kept'), carousel('A')] },
      ]);
      const fallen = render(panel, { nativeBlocks: false }).blocks;
      expect(fallen).toMatchObject(
        kept.length ? [{ type: 'container', child_blocks: kept }] : []
      );
      expect(JSON.stringify(fallen)).not.toContain('as text');
    }
  );

  it('drops the blocks of a nativeFallback none node a parent unwraps, and holds withoutNativeBlocks for it', () => {
    const chart = withNativeFallback(
      [slackWithFallback(pie(), [section('as text')]), section('Sentence')],
      'none'
    );
    const inner = slackContainer('Panel', chart);
    const outer = () => slackContainer('Outer', inner);
    const native = render(outer);
    expect(native.blocks).toMatchObject([
      {
        type: 'container',
        child_blocks: [{ type: 'header' }, section('Sentence')],
      },
    ]);
    const without = render(outer, { nativeBlocks: false });
    expect(JSON.stringify(without.blocks)).toContain('Panel');
    expect(JSON.stringify(without.blocks)).not.toMatch(/as text|Sentence/);
    expect(native.withoutNativeBlocks?.blocks).toEqual(without.blocks);
  });

  it('keeps every field of a section beside a native chart under nativeFallback none', () => {
    const fields = Array.from({ length: 11 }, (_, index) => ({
      type: 'mrkdwn' as const,
      text: `field ${index}`,
    }));
    const node = () =>
      withNativeFallback(
        [
          slackWithFallback(pie(), [section('as text')]),
          { type: 'section', fields } satisfies SlackSectionBlock,
        ],
        'none'
      ) as SlackBlock[];
    const posted = render(node).blocks.flatMap((block) =>
      block.type === 'section' ? (block.fields ?? []) : []
    );
    expect(posted).toEqual(fields);
    expect(render(node, { nativeBlocks: false }).blocks).toEqual([]);
  });

  it('leaves a block with no fallback as it is', () => {
    const plain = () => [section('Kept'), carousel('A')];
    expect(render(plain, { nativeBlocks: false }).blocks).toEqual(
      render(plain).blocks
    );
  });

  it("lists a picture fallback's upload in assets only once it is posted", () => {
    const charted = (collector?: SlackAssetCollector) => [
      slackWithFallback(pie(), [
        picture(collector!.allocate({ type: 'n' }, 'alt')),
      ]),
    ];
    expect(render(charted, { collectAssets: true }).assets).toEqual([]);
    const fallen = render(charted, {
      collectAssets: true,
      nativeBlocks: false,
    });
    expect(fallen.blocks).toEqual([picture('asset-0')]);
    expect(fallen.assets).toEqual([
      expect.objectContaining({ ref: 'asset-0' }),
    ]);
  });
});
