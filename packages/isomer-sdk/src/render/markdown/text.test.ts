/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import {
  type MarkdownBlock,
  markdownContent,
} from '../../define/markdown_content';

import { md } from './builder';
import { markdownContentToText } from './text';

const text = (source: string): string =>
  markdownContentToText(md.authored(source));

describe('markdownContentToText', () => {
  it('drops emphasis marks and prints a link as its label and URL', () => {
    expect(text('**bold** and _it_ and [a link](https://x.co)')).toBe(
      'bold and it and a link (https://x.co)'
    );
    expect(text('~~gone~~ `code` ***both***')).toBe('gone code both');
  });

  it('prints a link whose label is its destination once', () => {
    expect(text('<https://x.co> and www.x.co and a@b.co')).toBe(
      'https://x.co and www.x.co and a@b.co'
    );
  });

  it('prints only the label of a link the URL policy blocks', () => {
    expect(text('[click](javascript:alert(1))')).toBe('click');
  });

  it('applies the URL policy to content built outside `md`', () => {
    const forged = {
      type: 'paragraph',
      children: [
        { type: 'link', url: 'javascript:alert(1)', children: [] },
        { type: 'text', value: ' ' },
        {
          type: 'link',
          url: 'javascript:alert(1)',
          children: [{ type: 'text', value: 'click' }],
        },
      ],
      [markdownContent]: 'block',
    } as unknown as MarkdownBlock;
    expect(markdownContentToText(forged)).toBe(' click');
  });

  it("gives every table row the header's width", () => {
    expect(text('|a|b|\n|-|-|\n|1|\n|1|2|3|4|')).toBe('a | b\n1 | \n1 | 2');
  });

  it('prints an image as its alt text', () => {
    expect(text('![a chart](https://x.co/c.png)')).toBe('a chart');
  });

  it('reads headings, lists, quotes, code, and tables as plain text', () => {
    expect(
      text(
        [
          '## Top **hosts**',
          '',
          '- one',
          '  - nested',
          '- [x] done',
          '',
          '3. three',
          '4. four',
          '',
          '> quoted _line_',
          '',
          '```',
          '**kept**',
          '```',
          '',
          '| host | errors |',
          '| --- | ---: |',
          '| web-1 | **42** |',
        ].join('\n')
      )
    ).toBe(
      [
        'Top hosts',
        '',
        '- one\n  - nested\n- [x] done',
        '',
        '3. three\n4. four',
        '',
        '> quoted line',
        '',
        '**kept**',
        '',
        'host | errors\nweb-1 | 42',
      ].join('\n')
    );
  });

  it('reads content built with md', () => {
    expect(
      markdownContentToText([
        md.paragraph(md.strong('3'), ' open alerts'),
        md.paragraph(md.link('Review', 'https://x.co')),
      ])
    ).toBe('3 open alerts\n\nReview (https://x.co)');
  });
});
