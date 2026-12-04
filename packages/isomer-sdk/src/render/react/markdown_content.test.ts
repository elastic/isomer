/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { MarkdownContent } from '../../define/markdown_content';
import { md } from '../markdown/builder';
import { SAFE_INPUTS } from '../markdown/safe_inputs.fixtures';

import {
  type MarkdownContentElement,
  type MarkdownContentOptions,
  renderMarkdownContent,
} from './markdown_content';

// React 19 hoists a preload `link` for each `img`; React 18 does not.
const html = (
  content: MarkdownContent,
  options?: MarkdownContentOptions
): string =>
  renderToStaticMarkup(renderMarkdownContent(content, options)).replace(
    /<link rel="preload" as="image"[^>]*\/>/g,
    ''
  );

describe('renderMarkdownContent', () => {
  it('renders builder blocks', () => {
    expect(
      html([
        md.heading(2, 'Title'),
        md.paragraph(
          md.strong('bold'),
          ' ',
          md.emphasis('em'),
          ' ',
          md.code('x'),
          ' ',
          md.link('docs', 'https://a.b/c')
        ),
        md.list(['one', 'two']),
        md.list(['a', 'b'], { ordered: true, start: 3 }),
        md.blockquote(md.paragraph('quoted')),
        md.codeBlock('const a = 1;', 'ts'),
        md.table(['A', 'B'], [['1', '2']]),
      ])
    ).toBe(
      '<h2>Title</h2>' +
        '<p><strong>bold</strong> <em>em</em> <code>x</code> <a href="https://a.b/c">docs</a></p>' +
        '<ul><li>one</li><li>two</li></ul>' +
        '<ol start="3"><li>a</li><li>b</li></ol>' +
        '<blockquote><p>quoted</p></blockquote>' +
        '<pre><code class="language-ts">const a = 1;</code></pre>' +
        '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'
    );
  });

  it('renders authored source from its GFM parse', () => {
    expect(
      html(
        md.authored(
          [
            '# Heading',
            '',
            'A **bold** and ~~struck~~ [link](https://a.b "t") with `code`.',
            '',
            '- [x] done',
            '- [ ] todo',
            '',
            '| L | R |',
            '| :- | -: |',
            '| 1 | 2 |',
            '',
            '---',
            '',
            '```js',
            'run();',
            '```',
          ].join('\n')
        )
      )
    ).toBe(
      '<h1>Heading</h1>' +
        '<p>A <strong>bold</strong> and <del>struck</del> <a href="https://a.b" title="t">link</a> with <code>code</code>.</p>' +
        '<ul><li><input type="checkbox" disabled="" checked=""/> done</li><li><input type="checkbox" disabled=""/> todo</li></ul>' +
        '<table><thead><tr><th style="text-align:left">L</th><th style="text-align:right">R</th></tr></thead><tbody><tr><td style="text-align:left">1</td><td style="text-align:right">2</td></tr></tbody></table>' +
        '<hr/>' +
        '<pre><code class="language-js">run();</code></pre>'
    );
  });

  it('resolves reference links and images', () => {
    expect(
      html(
        md.authored(
          '[docs][d] ![alt][i]\n\n[d]: https://a.b/docs\n[i]: https://a.b/i.png'
        )
      )
    ).toBe(
      '<p><a href="https://a.b/docs">docs</a> <img src="https://a.b/i.png" alt="alt"/></p>'
    );
  });

  it('keeps definition titles on resolved links and images', () => {
    expect(
      html(md.authored('[docs][d] ![alt][d]\n\n[d]: https://a.b/x.png "Help"'))
    ).toBe(
      '<p><a href="https://a.b/x.png" title="Help">docs</a> <img src="https://a.b/x.png" alt="alt" title="Help"/></p>'
    );
  });

  it('keeps a destination as parsed, without decoding it again', () => {
    expect(
      html(
        md.authored(
          '[x](https://a.test/?q=&amp;lt;) ![y](https://a.test/i.png?q=&amp;lt;)'
        )
      )
    ).toBe(
      '<p><a href="https://a.test/?q=&amp;lt;">x</a> <img src="https://a.test/i.png?q=&amp;lt;" alt="y"/></p>'
    );
  });

  it('keeps separate paragraphs in a list item apart', () => {
    expect(
      html([
        md.list([[md.paragraph('first'), md.paragraph('second')]]),
        md.authored('- first\n\n  second\n- tight'),
      ])
    ).toBe(
      '<ul><li><p>first</p><p>second</p></li></ul>' +
        '<ul><li><p>first</p><p>second</p></li><li><p>tight</p></li></ul>'
    );
  });

  it('keeps paragraphs in a list loosened by blank lines between items', () => {
    expect(html(md.authored('- one\n\n- two'))).toBe(
      '<ul><li><p>one</p></li><li><p>two</p></li></ul>'
    );
  });

  it('puts a loose task item’s checkbox in its first paragraph', () => {
    expect(html(md.authored('- [x] first\n\n  second'))).toBe(
      '<ul><li><p><input type="checkbox" disabled="" checked=""/> first</p><p>second</p></li></ul>'
    );
  });

  it('degrades blocked links and images as `md` does', () => {
    expect(
      html([
        md.paragraph(md.link('label', 'javascript:alert(1)')),
        md.paragraph(md.image('alt', 'javascript:alert(1)')),
      ])
    ).toBe('<p><a href="#">label</a></p><p>alt</p>');
    expect(
      html(md.authored('[x](javascript:alert(1)) ![y](data:text/html,z)'))
    ).toBe('<p>x y</p>');
  });

  it('applies the URL policy to nodes built outside `md`', () => {
    const raw = {
      [Symbol.for('elastic.isomer.markdown_content')]: 'block',
      type: 'paragraph',
      children: [
        {
          type: 'link',
          url: 'javascript:alert(1)',
          children: [{ type: 'text', value: 'x' }],
        },
        { type: 'image', url: 'javascript:alert(1)', alt: 'y' },
      ],
    } as unknown as MarkdownContent;
    expect(html(raw)).toBe('<p><a href="#">x</a>y</p>');
  });

  it('keeps source past the parse budget as literal paragraphs', () => {
    const source = `*${'x'.repeat(20_000)}*\n\n<b>next</b>`;
    const out = html(md.authored(source));
    expect(out).not.toContain('<em>');
    expect(out).not.toContain('<b>');
    expect(out).toContain('&lt;b&gt;next&lt;/b&gt;');
  });

  it('keeps source that sanitizing grows past the parse budget as literal paragraphs', () => {
    const lead = 'Use <b>bold</b> and **x**.';
    const source = `${lead}${' x'.repeat((16_380 - lead.length) / 2)}`;
    expect(source).toHaveLength(16_380);
    const out = html(md.authored(source));
    expect(out).toBe(
      `<p>${source.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`
    );
  });

  it('renders no markup from text that must stay text', () => {
    for (const input of SAFE_INPUTS) {
      const out = html(md.paragraph(input));
      expect(out).not.toMatch(
        /<(?:a|img|b|em|strong|del|h\d|ul|ol|li|blockquote|pre|table|hr)[\s>/]/
      );
    }
  });

  it('pads a short table row and drops cells past the header', () => {
    expect(
      html(md.authored('| a | b |\n| :- | -: |\n| 1 |\n| 1 | 2 | 3 |'))
    ).toBe(
      '<table><thead><tr><th style="text-align:left">a</th><th style="text-align:right">b</th></tr></thead>' +
        '<tbody><tr><td style="text-align:left">1</td><td style="text-align:right"></td></tr>' +
        '<tr><td style="text-align:left">1</td><td style="text-align:right">2</td></tr></tbody></table>'
    );
  });

  it('keeps a short row’s authored cells in a table too large to pad', () => {
    const header = `|${'h|'.repeat(500)}\n|${'-|'.repeat(500)}`;
    const source = `${header}\n${'| 1 |\n'.repeat(40)}`;
    const out = html(md.authored(source));
    expect(out.match(/<td>/g)).toHaveLength(40);
    expect(out.match(/<th>/g)).toHaveLength(500);
  });

  describe('footnotes', () => {
    // The id prefix comes from `useId`, whose form differs across React versions.
    const notes = (source: string): string => {
      const out = html(md.authored(source));
      const prefix = /id="([^"]*?)fn(?:ref)?-\d/.exec(out)?.[1];
      return prefix === undefined ? out : out.split(prefix).join('ID-');
    };
    const ref = (n: number, call = 1): string =>
      `<sup><a href="#ID-fn-${n}" id="ID-fnref-${n}${call > 1 ? `-${call}` : ''}" data-footnote-ref="">${n}</a></sup>`;
    const back = (n: number, call = 1): string =>
      call > 1
        ? ` <a href="#ID-fnref-${n}-${call}" data-footnote-backref="" aria-label="Back to reference ${n}-${call}">↩<sup>${call}</sup></a>`
        : ` <a href="#ID-fnref-${n}" data-footnote-backref="" aria-label="Back to reference ${n}">↩</a>`;
    const section = (...items: string[]): string =>
      `<section class="footnotes" data-footnotes="" aria-label="Footnotes"><ol>${items.join('')}</ol></section>`;

    it('numbers references by first use and lists cited definitions after the content', () => {
      expect(
        notes(
          'One[^b], two[^a], again[^b].\n\n[^a]: Alpha.\n[^b]: Beta.\n[^c]: Unused.'
        )
      ).toBe(
        `<p>One${ref(1)}, two${ref(2)}, again${ref(1, 2)}.</p>` +
          section(
            `<li id="ID-fn-1"><p>Beta.${back(1)}${back(1, 2)}</p></li>`,
            `<li id="ID-fn-2"><p>Alpha.${back(2)}</p></li>`
          )
      );
    });

    it('closes a definition ending in another block with its back-reference', () => {
      expect(
        notes('Text[^a].\n\n[^a]: First.\n\n    ```\n    code\n    ```')
      ).toBe(
        `<p>Text${ref(1)}.</p>` +
          section(
            `<li id="ID-fn-1"><p>First.</p><pre><code>code</code></pre>${back(1)}</li>`
          )
      );
    });

    it('numbers a note cited only from another note after those listed', () => {
      expect(notes('Text[^a].\n\n[^a]: See[^b].\n[^b]: Deep.')).toBe(
        `<p>Text${ref(1)}.</p>` +
          section(
            `<li id="ID-fn-1"><p>See${ref(2)}.${back(1)}</p></li>`,
            `<li id="ID-fn-2"><p>Deep.${back(2)}</p></li>`
          )
      );
    });

    it('links a note back to a citation from a later note', () => {
      expect(notes('A[^a], b[^b].\n\n[^a]: Alpha.\n[^b]: Beta, see[^a].')).toBe(
        `<p>A${ref(1)}, b${ref(2)}.</p>` +
          section(
            `<li id="ID-fn-1"><p>Alpha.${back(1)}${back(1, 2)}</p></li>`,
            `<li id="ID-fn-2"><p>Beta, see${ref(1, 2)}.${back(2)}</p></li>`
          )
      );
    });

    it('scopes a label to the authored source that defines it', () => {
      const out = html([
        md.authored('One[^1].\n\n[^1]: First.'),
        md.authored('Two[^1].\n\n[^1]: Second.'),
      ]);
      expect(out).toContain('First.');
      expect(out).toContain('Second.');
      expect(out.match(/data-footnote-ref/g)).toHaveLength(2);
      expect(out).toMatch(/One<sup><a [^>]*>1<\/a><\/sup>/);
      expect(out).toMatch(/Two<sup><a [^>]*>2<\/a><\/sup>/);
    });

    it('finds a definition nested in another', () => {
      const out = notes('Text[^b].\n\n[^a]: Outer.\n\n    [^b]: Inner.');
      expect(out).toContain(`<p>Text${ref(1)}.</p>`);
      expect(out).toContain('Inner.');
    });

    it('gives each render its own ids', () => {
      const content = md.authored('Text[^a].\n\n[^a]: Note.');
      const out = renderToStaticMarkup(
        createElement(
          'div',
          null,
          renderMarkdownContent(content),
          renderMarkdownContent(content)
        )
      );
      const ids = [...out.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
      expect(ids).toHaveLength(4);
      expect(new Set(ids).size).toBe(4);
    });

    it('prints a reference without a definition as its label', () => {
      expect(notes('Text[^a].')).toBe('<p>Text[^a].</p>');
    });
  });

  it('puts the class each element resolves to on it', () => {
    const className = (element: MarkdownContentElement): string =>
      [
        element.type,
        ...('depth' in element ? [element.depth] : []),
        ...('ordered' in element && element.ordered ? ['o'] : []),
        ...('header' in element && element.header ? ['h'] : []),
      ].join('-');
    expect(
      html(
        md.authored(
          [
            '## T',
            '',
            '**b** *e* ~~d~~ `c` [l](https://a.b) ![i](https://a.b/i.png)',
            '',
            '- [ ] one',
            '  1. nested',
            '',
            '> q',
            '',
            '```ts',
            'x',
            '```',
            '',
            '| A |',
            '| :- |',
            '| 1 |',
            '',
            '---',
          ].join('\n')
        ),
        { className }
      )
    ).toBe(
      '<h2 class="heading-2">T</h2>' +
        '<p class="paragraph"><strong class="strong">b</strong> <em class="emphasis">e</em> <del class="delete">d</del> <code class="inlineCode">c</code> <a href="https://a.b" class="link">l</a> <img src="https://a.b/i.png" alt="i" class="image"/></p>' +
        '<ul class="list-1"><li class="listItem"><input type="checkbox" disabled="" class="taskCheckbox"/> one<ol class="list-2-o"><li class="listItem">nested</li></ol></li></ul>' +
        '<blockquote class="blockquote"><p class="paragraph">q</p></blockquote>' +
        '<pre class="code"><code class="language-ts">x</code></pre>' +
        '<table class="table"><thead class="tableHead"><tr class="tableRow"><th style="text-align:left" class="tableCell-h">A</th></tr></thead><tbody class="tableBody"><tr class="tableRow"><td style="text-align:left" class="tableCell">1</td></tr></tbody></table>' +
        '<hr class="thematicBreak"/>'
    );
  });

  it('puts classes on footnote elements', () => {
    const out = renderToStaticMarkup(
      renderMarkdownContent(md.authored('Text[^a].\n\n[^a]: Note.'), {
        className: (element) =>
          element.type === 'list'
            ? `list-${element.depth}`
            : `x-${element.type}`,
      })
    );
    expect(out).toContain('<sup class="x-footnoteReference"><a href="#');
    expect(out).toContain(
      '<section class="footnotes x-footnotes" data-footnotes="" aria-label="Footnotes"><ol class="list-1"><li id="'
    );
    expect(out).toMatch(
      /<li id="[^"]*fn-1" class="x-listItem"><p class="x-paragraph">Note\. <a href="#[^"]*fnref-1" data-footnote-backref="" aria-label="Back to reference 1" class="x-footnoteBackReference">/
    );
  });

  it('adds no class where the resolver returns none', () => {
    const plain = md.authored('# H\n\n- a\n\n```js\nx\n```');
    expect(html(plain, { className: () => undefined })).toBe(html(plain));
    expect(
      html(plain, {
        className: ({ type }) => (type === 'list' ? 'l' : ''),
      })
    ).toBe(
      '<h1>H</h1><ul class="l"><li>a</li></ul><pre><code class="language-js">x</code></pre>'
    );
  });

  it('renders nothing for empty content', () => {
    expect(html(md.authored('  '))).toBe('');
    expect(html([])).toBe('');
  });
});
