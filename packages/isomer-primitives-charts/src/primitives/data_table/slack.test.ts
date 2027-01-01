/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { type SlackBlock, slackLimitProblems } from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../../pack';
import type { GridNode } from '../grid/schema';

import { dataTableTopHosts, examples as dataTableExamples } from './examples';

const view = (node: PrimitiveNode): Composition => ({
  type: 'composition',
  body: [node],
});

describe('dataTable', () => {
  const runtime = createIsomerRuntime({ packs: [chartsPack] });

  const slackOf = (node: PrimitiveNode, collectAssets = false) =>
    runtime.surfaces.slack.render(view(node), {
      heading: false,
      collectAssets,
    });
  const ofType = (blocks: readonly SlackBlock[], type: string) =>
    blocks.find((block) => block.type === type) as
      { rows: { type: string; text: string; value?: number }[][] } | undefined;

  it('sends a native Slack data_table in its starting order, not a picture', () => {
    const { blocks, assets } = slackOf(dataTableTopHosts, true);
    expect(assets).toHaveLength(0);
    expect(slackLimitProblems({ text: 'T', blocks })).toEqual([]);
    const data = ofType(blocks, 'data_table');
    expect(data?.rows.map((row) => row[0]?.text)).toEqual([
      'host.name',
      'web-02',
      'web-01',
      'db-01',
      'Other',
    ]);
    // A number keeps its formatted text and carries its value, so Slack sorts it as a number.
    expect(data?.rows[1]?.[1]).toEqual({
      type: 'raw_number',
      value: 6310,
      text: '6,310',
    });
    expect(data).toMatchObject({
      caption: dataTableTopHosts.title,
      row_header_column_index: 0,
    });
    expect(ofType(blocks, 'table')).toBeUndefined();
  });

  it('sends a dataTable with a footer, or in a grid section, as a table', () => {
    const paged = dataTableExamples.find(
      ({ name }) => name === 'Paged with a summary row'
    )!.node;
    expect(ofType(slackOf(paged).blocks, 'data_table')).toBeUndefined();
    expect(ofType(slackOf(paged).blocks, 'table')?.rows).toHaveLength(26);
    const panels = [{ x: 0, y: 0, w: 48, h: 4, node: dataTableTopHosts }];
    const inSection: GridNode = {
      type: 'grid',
      panels: [],
      sections: [{ title: 'Hosts', y: 0, panels }],
    };
    const sectioned = slackOf(inSection).blocks;
    expect(JSON.stringify(sectioned)).not.toContain('data_table');
    expect(JSON.stringify(sectioned)).toContain('"type":"table"');
    const loose: GridNode = { type: 'grid', panels };
    expect(ofType(slackOf(loose).blocks, 'data_table')).toBeDefined();
  });

  const chosen = dataTableExamples.find(
    ({ name }) => name === 'Chosen columns, widths and pre-rendered values'
  )!.node;
  /** Every string a block list draws, in order. */
  const slackTexts = (blocks: readonly unknown[]): string[] => {
    const texts: string[] = [];
    JSON.stringify(blocks, (key, value: unknown) => {
      if (key === 'text' && typeof value === 'string') {
        texts.push(value);
      }
      return value;
    });
    return texts;
  };

  it('sends the description and notes to Slack after the summary', () => {
    const { blocks } = runtime.surfaces.slack.render(view(chosen), {
      heading: false,
    });
    const texts = slackTexts(blocks);
    const description = texts.indexOf(
      'The most requested URLs in the last 24 hours.'
    );
    expect(description).toBeGreaterThan(0);
    expect(texts.indexOf('Most requested')).toBeGreaterThan(description);
  });

  it('keeps a description longer than a Slack section, and every note after it', () => {
    const description = 'word '.repeat(1_000).trim();
    const long = { ...chosen, description };
    const { blocks } = runtime.surfaces.slack.render(view(long), {
      heading: false,
    });
    const texts = slackTexts(blocks);
    expect(texts.join('').replace(/\s/g, '')).toContain(
      description.replace(/\s/g, '')
    );
    expect(texts).toContain('Most requested');
  });
});
