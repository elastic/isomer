/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  createTakumiImageBackend,
  type PdfInput,
  type TakumiPdfMetadata,
  type TakumiPdfOptions,
} from './backend';
import { input, pages, PIXEL, stable } from './backend.fixtures';
import { type ImagesInput } from './index';

const require = createRequire(import.meta.url);

describe('createTakumiImageBackend', () => {
  describe('pdf', () => {
    const text = (pdf: Buffer) => pdf.toString('latin1');
    /** `\b` keeps `/Pages` out of the count. */
    const pageCount = (pdf: Buffer) =>
      (text(pdf).match(/\/Type\s*\/Page\b/g) ?? []).length;

    it('writes one page per input at the shared size', async () => {
      const pdf = await createTakumiImageBackend().pdf(pages(['a', 'b', 'c']));

      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(text(pdf)).toMatch(/\/Count 3\b/);
      expect(pageCount(pdf)).toBe(3);
      // Points are CSS px × 0.75.
      expect(text(pdf)).toMatch(
        /MediaBox\s*\[\s*0\s+0\s+48(?:\.0+)?\s+24(?:\.0+)?\s*\]/
      );
    });

    it('draws with the input stylesheet alone, ignoring a stray `css` option', async () => {
      const backend = createTakumiImageBackend();
      const plain = await backend.pdf(pages(['a']), stable);
      const stray = await backend.pdf(pages(['a']), {
        ...stable,
        css: '.box { background: #0000ff; height: 400px }',
      } as TakumiPdfOptions);

      expect(stray.equals(plain)).toBe(true);
    });

    it('adds no page for content clipped inside a page', async () => {
      const rows = Array.from(
        { length: 200 },
        (_, row) => `<tr><td>row ${row}</td></tr>`
      ).join('');
      const backend = createTakumiImageBackend();

      for (const clip of [
        'height:1px;overflow:hidden',
        // A visually hidden table, as screen-reader-only styles hide it.
        'position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden',
      ]) {
        const html = `<div>Visible<div style="${clip}"><table>${rows}</table></div></div>`;
        for (const count of [1, 3]) {
          const deck: PdfInput = {
            pages: Array.from({ length: count }, () => ({ html })),
            css: '',
            width: 400,
            height: 300,
          };
          const fixed = await backend.pdf(deck);
          const content = await backend.pdf({
            ...deck,
            heightMode: 'content',
          });

          expect(pageCount(fixed)).toBe(count);
          expect(pageCount(content)).toBe(count);
        }
      }
    });

    it('renders the same pages twice to identical bytes at a fixed creation date', async () => {
      const backend = createTakumiImageBackend();
      const first = await backend.pdf(pages(['a']), stable);
      const second = await backend.pdf(pages(['a']), stable);

      expect(first.equals(second)).toBe(true);
    });

    it('applies the shared stylesheet', async () => {
      const backend = createTakumiImageBackend();
      const red = await backend.pdf(pages(['a']), stable);
      const blue = await backend.pdf(
        pages(['a'], '.box { background: #0000ff; }'),
        stable
      );

      expect(red.equals(blue)).toBe(false);
    });

    it('rejects an empty page list', async () => {
      await expect(createTakumiImageBackend().pdf(pages([]))).rejects.toThrow(
        /at least one/
      );
    });

    it('exposes only the document options', () => {
      expectTypeOf<TakumiPdfOptions>().toEqualTypeOf<{
        metadata?: TakumiPdfMetadata;
        uncoveredText?: 'error' | 'placeholder' | 'blank';
        images?: ImagesInput;
        outline?: boolean;
        lang?: string;
        backgroundColor?: string;
      }>();
    });

    const headed: PdfInput = {
      ...pages(['']),
      pages: [{ html: '<h1>Heading</h1>' }],
    };

    // Page text is in compressed content streams, so these literals appear only in document-level objects.
    it.each([
      ['outline', { outline: true }, [/\/Outlines\b/, /\(Heading\)/]],
      ['lang', { lang: 'fr' }, [/\/Lang\s*\(fr\)/]],
      [
        'metadata',
        { metadata: { ...stable.metadata, title: 'Deck' } },
        [/\/Title\s*\(Deck\)/],
      ],
    ] as const)('forwards `%s` to the document', async (_, option, marks) => {
      const backend = createTakumiImageBackend();
      try {
        const plain = text(await backend.pdf(headed, stable));
        const optioned = text(
          await backend.pdf(headed, { ...stable, ...option })
        );

        for (const mark of marks) {
          expect(plain).not.toMatch(mark);
          expect(optioned).toMatch(mark);
        }
      } finally {
        await backend.close();
      }
    });

    it('points the `outline` bookmark at the page its heading is on', async () => {
      const backend = createTakumiImageBackend();
      try {
        const pdf = text(
          await backend.pdf(
            { ...headed, pages: [{ html: '<p>Intro</p>' }, ...headed.pages] },
            { ...stable, outline: true }
          )
        );
        const object = (id: string | undefined) =>
          pdf.match(new RegExp(`\\b${id} 0 obj\\s*([\\s\\S]*?)endobj`))?.[1];
        const tree = pdf.match(/<<[^<>]*\/Type\s*\/Pages\b[^<>]*>>/)?.[0];
        const kids = [
          ...(tree
            ?.match(/\/Kids\s*\[([^\]]*)\]/)?.[1]
            ?.matchAll(/(\d+) 0 R/g) ?? []),
        ].map(([, id]) => id);
        const item = pdf.match(/<<[^<>]*\(Heading\)[^<>]*>>/)?.[0];
        const [, inline, ref] =
          item?.match(/\/Dest\s*(?:\[\s*(\d+) 0 R|(\d+) 0 R)/) ?? [];
        const page = inline ?? object(ref)?.match(/^\s*\[\s*(\d+) 0 R/)?.[1];

        expect(kids).toHaveLength(2);
        expect(page).toBe(kids[1]);
        expect(object(page)).toMatch(/\/Type\s*\/Page\b(?!s)/);
      } finally {
        await backend.close();
      }
    });

    it('forwards `backgroundColor` to the document', async () => {
      const backend = createTakumiImageBackend();
      try {
        const plain = await backend.pdf(headed, stable);
        const green = await backend.pdf(headed, {
          ...stable,
          backgroundColor: '#00ff00',
        });
        const blue = await backend.pdf(headed, {
          ...stable,
          backgroundColor: '#0000ff',
        });

        expect(green.equals(plain)).toBe(false);
        expect(blue.equals(plain)).toBe(false);
        expect(green.equals(blue)).toBe(false);
      } finally {
        await backend.close();
      }
    });

    it('rejects a glyph no registered font covers unless told otherwise', async () => {
      const backend = createTakumiImageBackend();

      await expect(backend.pdf(pages(['✓']))).rejects.toThrow(/U\+2713/);
      const blank = await backend.pdf(pages(['✓']), {
        uncoveredText: 'blank',
      });
      expect(blank.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });

    it('registers fonts on the pdf engine', async () => {
      const file =
        require.resolve('@fontsource/inter/files/inter-latin-700-normal.woff2');
      const css = '.box { font-family: Inter; font-weight: 700; }';
      const styled = await createTakumiImageBackend({
        fonts: [{ name: 'Inter', weight: 700, data: () => readFile(file) }],
      }).pdf(pages(['Ag'], css), stable);
      const fallback = await createTakumiImageBackend().pdf(
        pages(['Ag'], css),
        stable
      );

      expect(styled.equals(fallback)).toBe(false);
    });

    it('draws an image only from the bytes it is given', async () => {
      const src = 'https://example.invalid/logo.png';
      const withImage: PdfInput = {
        ...pages(['']),
        pages: [{ html: `<img src="${src}" width="16" height="16"/>` }],
      };
      const backend = createTakumiImageBackend();
      const blank = await backend.pdf(withImage, stable);
      const drawn = await backend.pdf(withImage, {
        ...stable,
        images: [{ src, data: PIXEL }],
      });

      expect(blank.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(drawn.equals(blank)).toBe(false);
    });

    it('reads a lazy font once per engine', async () => {
      let reads = 0;
      const file =
        require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff2');
      const backend = createTakumiImageBackend({
        fonts: [
          {
            name: 'Inter',
            weight: 400,
            data: () => {
              reads += 1;
              return readFile(file);
            },
          },
        ],
      });

      await backend.png(input('.box { font-family: Inter; }'));
      await backend.pdf(pages(['a'], '.box { font-family: Inter; }'));
      await backend.pdf(pages(['a'], '.box { font-family: Inter; }'));

      expect(reads).toBe(2);
    });

    it('retries font registration after a failed load', async () => {
      let reads = 0;
      const file =
        require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff2');
      const backend = createTakumiImageBackend({
        fonts: [
          {
            name: 'Inter',
            weight: 400,
            data: () => {
              reads += 1;
              return reads === 1
                ? Promise.reject(new Error('transient'))
                : readFile(file);
            },
          },
        ],
      });

      await expect(
        backend.pdf(pages(['a'], '.box { font-family: Inter; }'))
      ).rejects.toThrow('transient');
      const pdf = await backend.pdf(
        pages(['a'], '.box { font-family: Inter; }')
      );

      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(reads).toBe(2);
    });
  });
});
