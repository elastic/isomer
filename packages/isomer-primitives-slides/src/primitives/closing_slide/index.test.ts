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

import { slideDeckFrame, slidesPack } from '../../pack';
import { closing, closingShares } from '../../theme/components/closing';
import { frameContentWidth } from '../../theme/components/frame';
import { expectCountBounds } from '../bounds.fixtures';
import { sizeForLines, trackWidth } from '../size';

import { example, fullExample, linkOnlyExample } from './examples';
import {
  closingSlidePrimitive,
  markdown as markdownContent,
  slack,
  text,
} from './index';
import { type ClosingSlideNode } from './schema';

const { schema } = closingSlidePrimitive;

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
  ...linkOnlyExample,
  links: [{ label: 'Chat', href: 'javascript:alert(1)', text: 'chat' }],
};

describe('closingSlide', () => {
  it('holds one to four links', () => {
    const { errors } = runtime.validate(
      compose({ ...linkOnlyExample, links: Array(5).fill(example.links[0]) })
    );
    expect(errors.map(({ path }) => path)).toContain('body[0].body[0].links');
  });

  it('renders text, markdown, and Slack with paths', () => {
    expect(text(example)).toMatchInlineSnapshot(`
      "START HERE

      DOCS · example.com/ledger/docs
      RUNBOOK · example.com/ledger/runbook

      - Issue a refund: The refunds guide, then POST /refunds
      - Reconcile a day: The settlement report and its columns
      - Handle a dispute: The chargeback flow and its deadlines
      - Go on call: The runbook and the escalation list"
    `);
    expect(markdown(example)).toMatchInlineSnapshot(`
      "# Start here

      **DOCS** · [example.com/ledger/docs](https://example.com/ledger/docs)

      **RUNBOOK** · [example.com/ledger/runbook](https://example.com/ledger/runbook)

      - **Issue a refund**: The refunds guide, then \`POST /refunds\`
      - **Reconcile a day**: The settlement report and its columns
      - **Handle a dispute**: The chargeback flow and its deadlines
      - **Go on call**: The runbook and the escalation list"
    `);
    expect(
      slack({
        ...linkOnlyExample,
        paths: [{ title: 'Issue a refund', body: 'The guide, then `POST`' }],
      })
    ).toMatchInlineSnapshot(`
      [
        {
          "text": {
            "emoji": true,
            "text": "Thank you",
            "type": "plain_text",
          },
          "type": "header",
        },
        {
          "text": {
            "text": "*QUESTIONS* · <mailto:payments@example.com|payments@example.com>",
            "type": "mrkdwn",
          },
          "type": "section",
        },
        {
          "elements": [
            {
              "elements": [
                {
                  "elements": [
                    {
                      "style": {
                        "bold": true,
                      },
                      "text": "Issue a refund",
                      "type": "text",
                    },
                    {
                      "text": ": ",
                      "type": "text",
                    },
                    {
                      "text": "The guide, then ",
                      "type": "text",
                    },
                    {
                      "style": {
                        "code": true,
                      },
                      "text": "POST",
                      "type": "text",
                    },
                  ],
                  "type": "rich_text_section",
                },
              ],
              "style": "bullet",
              "type": "rich_text_list",
            },
          ],
          "type": "rich_text",
        },
      ]
    `);
  });

  it('prints an address the link text does not already show', () => {
    expect(
      text({
        ...linkOnlyExample,
        links: [{ label: 'Docs', href: '/docs', text: 'The docs' }],
      })
    ).toMatchInlineSnapshot(`
      "THANK YOU

      DOCS · The docs (/docs)"
    `);
  });

  it('links only an absolute URL in Slack', () => {
    const [, links] = slack({
      ...linkOnlyExample,
      links: [
        { label: 'Docs', href: '/docs', text: 'The docs' },
        { label: 'Src', href: 'https://example.com/src', text: 'Source' },
      ],
    });
    expect(links).toMatchObject({
      text: {
        text: '*DOCS* · The docs\n*SRC* · <https://example.com/src|Source>',
      },
    });
  });

  it('links a relative URL in Slack against the host baseUrl', () => {
    const relative: ClosingSlideNode = {
      ...linkOnlyExample,
      links: [{ label: 'Docs', href: '/docs', text: 'The docs' }],
    };
    const { blocks } = runtime.surfaces.slack.renderNode(relative, {
      baseUrl: 'https://kibana.example/app/',
    });
    expect(blocks).toContainEqual(
      expect.objectContaining({
        text: {
          type: 'mrkdwn',
          text: '*DOCS* · <https://kibana.example/docs|The docs>',
        },
      })
    );
  });

  it('drops an unsafe href', () => {
    expect(() => runtime.surfaces.html.render(compose(unsafe))).toThrow(
      expect.objectContaining({ name: 'CompositionValidationError' })
    );
    expect(markdown(unsafe)).toMatchInlineSnapshot(`
      "# Thank you

      **CHAT** · [chat](#)"
    `);
    const html = renderToStaticMarkup(
      runtime.surfaces.react.render(compose(unsafe))
    );
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<a ');
  });

  describe('title size', () => {
    const titleOf = (length: number) =>
      'Next '.repeat(46).slice(0, length).trim();
    const stepOf = (node: object) =>
      /closing-titleSize-(\w+)/.exec(
        runtime.surfaces.html.render(compose(node)).html
      )?.[1];
    const layouts = [
      {
        name: 'beside paths',
        node: example,
        width: trackWidth(frameContentWidth, closingShares, closing.columnGap),
      },
      {
        name: 'alone',
        node: { ...linkOnlyExample, paths: undefined },
        width: frameContentWidth,
      },
    ];

    it.each(layouts)(
      'steps down at each boundary of its width $name',
      ({ node, width }) => {
        const measured = (title: string) =>
          sizeForLines(
            undefined,
            title,
            closing.title.tracking,
            width,
            closing.titleSizes
          );
        const flips = Array.from(
          { length: 229 },
          (_, index) => index + 2
        ).filter(
          (length) =>
            measured(titleOf(length)) !== measured(titleOf(length - 1))
        );
        expect(flips.map((length) => measured(titleOf(length)))).toEqual([
          'm',
          's',
        ]);
        for (const length of flips) {
          for (const title of [titleOf(length - 1), titleOf(length)]) {
            expect(stepOf({ ...node, title })).toBe(measured(title));
          }
        }
      }
    );

    it('measures a title alone at the full width', () => {
      const title = 'Questions and next steps';
      expect(stepOf({ ...linkOnlyExample, title, paths: undefined })).toBe('l');
      expect(stepOf({ ...example, title })).toBe('s');
    });

    it('keeps an authored size', () => {
      expect(stepOf({ ...example, title: titleOf(200), size: 'l' })).toBe('l');
      expect(stepOf({ ...example, title: 'Next', size: 's' })).toBe('s');
    });
  });
});

describe('closingSlide counts', () => {
  it('holds one to four links and one to five paths, as its fullest example does', () => {
    expectCountBounds(
      schema,
      example,
      'links',
      [1, 4],
      example.links[0],
      fullExample
    );
    expectCountBounds(
      schema,
      example,
      'paths',
      [1, 5],
      example.paths?.[0],
      fullExample
    );
  });

  it('bolds a label with edge whitespace in Slack', () => {
    const [, links] = slack({
      ...linkOnlyExample,
      links: [{ label: ' Docs\n', href: 'https://example.com', text: 'docs' }],
    });
    expect(links).toMatchObject({
      text: { text: '*DOCS* · <https://example.com|docs>' },
    });
  });
});
