/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { describe, expect, it } from 'vitest';

import {
  renderedHtmlElementTexts,
  renderedHtmlText,
} from '../../content_parity.fixtures';
import { slideDeckFrame, slidesPack } from '../../pack';
import { frameContentWidth } from '../../theme/components/frame';
import { section, sectionShares } from '../../theme/components/section';
import { expectCountBounds } from '../bounds.fixtures';
import { sizeForLines, trackWidth } from '../size';

import { example, linkedExample, longExample } from './examples';
import {
  markdown as markdownContent,
  sectionSlidePrimitive,
  slack,
  text,
} from './index';
import { type SectionSlideNode } from './schema';

const { schema } = sectionSlidePrimitive;

const runtime = createIsomerRuntime({
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
});

const compose = (node: object): Composition => ({
  type: 'view',
  body: [
    { type: 'slideFrame', tone: 'inverse', body: [node] } as PrimitiveNode,
  ],
});

const markdown = (node: Parameters<typeof markdownContent>[0]): string =>
  serializeMarkdown(markdownContent(node));

const unsafe = {
  ...linkedExample,
  slides: [
    linkedExample.slides[0]!,
    {
      text: linkedExample.slides[1]?.text ?? 'A certificate expired',
      href: 'javascript:alert(1)',
    },
  ],
};

describe('sectionSlide', () => {
  it('renders text, markdown, and Slack', () => {
    expect(text(example)).toMatchInlineSnapshot(`
      "02 · SETTLEMENT
      1. Refunds settle in two days, not five
      2. The ledger writes before the fraud check
      3. Three batch windows are gone"
    `);
    expect(markdown(example)).toMatchInlineSnapshot(`
      "# 02 · Settlement

      1. Refunds settle in two days, not five
      2. The ledger writes before the fraud check
      3. Three batch windows are gone"
    `);
    expect(slack(example)).toMatchInlineSnapshot(`
      [
        {
          "text": {
            "emoji": true,
            "text": "02 · Settlement",
            "type": "plain_text",
          },
          "type": "header",
        },
        {
          "elements": [
            {
              "elements": [
                {
                  "elements": [
                    {
                      "text": "Refunds settle in two days, not five",
                      "type": "text",
                    },
                  ],
                  "type": "rich_text_section",
                },
                {
                  "elements": [
                    {
                      "text": "The ledger writes before the fraud check",
                      "type": "text",
                    },
                  ],
                  "type": "rich_text_section",
                },
                {
                  "elements": [
                    {
                      "text": "Three batch windows are gone",
                      "type": "text",
                    },
                  ],
                  "type": "rich_text_section",
                },
              ],
              "style": "ordered",
              "type": "rich_text_list",
            },
          ],
          "type": "rich_text",
        },
      ]
    `);
  });

  it('links each line that has an href in markdown and HTML', () => {
    expect(markdown(linkedExample)).toMatchInlineSnapshot(`
      "# 04 · The incident

      1. [Checkout failed for 41 minutes](#slide-12)
      2. [A certificate expired on **one** gateway](#slide-13)
      3. [Alerts fired, but to the wrong rotation](#slide-14)
      4. [Recovery took one config change](#slide-15)
      5. [What we changed afterwards](#slide-16)"
    `);
    expect(runtime.surfaces.html.render(compose(linkedExample)).html).toContain(
      'href="#slide-13"'
    );
  });

  it('links only an absolute URL in Slack', () => {
    const blocks = JSON.stringify(
      slack({
        ...example,
        slides: [
          { text: 'Anchored', href: '#slide-12' },
          { text: 'Hosted', href: 'https://example.com/deck/13' },
        ],
      })
    );
    expect(blocks).not.toContain('#slide-12');
    expect(blocks).toContain('"url":"https://example.com/deck/13"');
  });

  it('links a relative line against the host baseUrl, but not an in-deck anchor', () => {
    const relative: SectionSlideNode = {
      ...example,
      slides: [
        { text: 'Anchored', href: '#slide-12' },
        { text: 'Hosted', href: 'deck/13' },
      ],
    };
    const { blocks } = runtime.surfaces.slack.renderNode(relative, {
      baseUrl: 'https://kibana.example/app/',
    });
    const json = JSON.stringify(blocks);
    expect(json).not.toContain('slide-12');
    expect(json).toContain('"url":"https://kibana.example/app/deck/13"');
  });

  it('sets a line whose href is unsafe as plain text', () => {
    expect(() => runtime.surfaces.html.render(compose(unsafe))).toThrow(
      expect.objectContaining({ name: 'CompositionValidationError' })
    );
    expect(markdown(unsafe)).toMatchInlineSnapshot(`
      "# 04 · The incident

      1. [Checkout failed for 41 minutes](#slide-12)
      2. A certificate expired on **one** gateway"
    `);
    const html = renderToStaticMarkup(
      runtime.surfaces.react.render(compose(unsafe))
    );
    expect(html).not.toContain('javascript:');
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it('reads its number and title apart in the heading', () => {
    const { html } = runtime.surfaces.html.render(compose(example));
    expect(renderedHtmlElementTexts(html, 'h1')[0]).toBe('02 Settlement');
  });

  describe('title size', () => {
    const titleOf = (length: number) =>
      'Part '.repeat(46).slice(0, length).trim();
    const stepOf = (title: string, size?: string) =>
      /section-titleSize-(\w+)/.exec(
        runtime.surfaces.html.render(compose({ ...example, title, size })).html
      )?.[1];
    const measured = (title: string) =>
      sizeForLines(
        undefined,
        title,
        section.title.tracking,
        trackWidth(frameContentWidth, sectionShares, section.columnGap),
        section.titleSizes
      );
    const flips = Array.from({ length: 220 }, (_, index) => index + 2).filter(
      (length) => measured(titleOf(length)) !== measured(titleOf(length - 1))
    );

    it('steps down at each boundary of its column width', () => {
      expect(flips.map((length) => measured(titleOf(length)))).toEqual([
        'm',
        's',
      ]);
      for (const length of flips) {
        expect(stepOf(titleOf(length - 1))).toBe(measured(titleOf(length - 1)));
        expect(stepOf(titleOf(length))).toBe(measured(titleOf(length)));
      }
    });

    it('keeps an authored size', () => {
      expect(stepOf(titleOf(200), 'l')).toBe('l');
      expect(stepOf('Part', 's')).toBe('s');
    });
  });
});

describe('sectionSlide counts', () => {
  it('holds one to eight slides, as its longest example does', () => {
    expectCountBounds(
      schema,
      example,
      'slides',
      [1, 8],
      { text: 'One' },
      longExample
    );
  });

  it('numbers its lines in HTML as text, Markdown, and Slack do', () => {
    const { html } = runtime.surfaces.html.render(compose(example));
    expect(renderedHtmlText(html)).toContain('1.Refunds settle in two days');
    expect(text(example)).toContain('1. Refunds settle in two days');
  });
});
