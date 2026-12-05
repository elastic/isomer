/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import type { SlackSectionBlock, SlackTableBlock } from './blocks';
import { slackContainer } from './container';
import {
  capBlocksPerMessage,
  slackFallbackOf,
  slackWithFallback,
} from './fallback';
import { fitBlock } from './fit_blocks';
import { slackLimitProblems } from './limit_problems';
import { unmodeledSlackBlock } from './unmodeled';

const carousel = (label: string) =>
  unmodeledSlackBlock({
    type: 'carousel',
    elements: [{ type: 'card', label }],
  });

const pie = () =>
  unmodeledSlackBlock({
    type: 'data_visualization',
    title: 'Share',
    chart: { type: 'pie', segments: [{ label: 'a', value: 1 }] },
  });

describe('slackWithFallback on a block Isomer does not model', () => {
  it('swaps in the fallback inside a container when its placement is top-level only', () => {
    const block = slackWithFallback(carousel('A'), [section('as text')], {
      topLevelOnly: true,
    });
    const [container] = slackContainer('Panel', [block]);
    expect(container).toMatchObject({ child_blocks: [section('as text')] });
  });

  it('swaps in the fallback past its placement count per message', () => {
    const block = (label: string) =>
      slackWithFallback(carousel(label), [section(`${label} as text`)], {
        perMessage: 1,
      });
    const capped = capBlocksPerMessage([block('A'), block('B')], fitBlock);
    expect(capped).toEqual([block('A'), section('B as text')]);
    expect(
      slackLimitProblems({ text: '', blocks: [block('A'), block('B')] })
    ).toContain('The message carousel blocks has 2; Slack allows 1.');
  });

  it('keeps Isomer rule over the placement a block carries', () => {
    const block = slackWithFallback(pie(), [section('as text')], {
      perMessage: 5,
    });
    expect(capBlocksPerMessage([block, block, block], fitBlock)).toEqual([
      block,
      block,
      section('as text'),
    ]);
  });

  it('passes through with no placement and no rule', () => {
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

describe('slackWithFallback on a block that already carries a placement', () => {
  it('keeps the placement when given a new fallback', () => {
    const placed = slackWithFallback(carousel('A'), [section('as text')], {
      topLevelOnly: true,
    });
    const replaced = slackWithFallback(placed, [section('as picture')]);
    const [container] = slackContainer('Panel', [replaced]);
    expect(container).toMatchObject({ child_blocks: [section('as picture')] });
  });
});
