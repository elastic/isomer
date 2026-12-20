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
  type ImageInput,
  type PdfInput,
  type TakumiRenderOptions,
} from './backend';
import { input } from './backend.fixtures';
import { RASTER_OVER_BUDGET } from './index';
import { decodePng, PNG_MAGIC } from './png.fixtures';

const require = createRequire(import.meta.url);

describe('createTakumiImageBackend', () => {
  it('rasterizes the tree at the input viewport', async () => {
    expectTypeOf<TakumiRenderOptions>().toEqualTypeOf<{
      scale?: number;
      devicePixelRatio?: number;
    }>();

    const png = await createTakumiImageBackend().png(
      input('.box { background: #ff0000; }')
    );

    expect(png.subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
    // IHDR carries the dimensions as big-endian u32s at a fixed offset.
    expect(png.readUInt32BE(16)).toBe(64);
    expect(png.readUInt32BE(20)).toBe(32);
  });

  it('draws table cell content centred vertically, as a browser does', async () => {
    const { pixel } = decodePng(
      await createTakumiImageBackend().png({
        html: '<table><tbody><tr><td><div class="mark"></div></td></tr></tbody></table>',
        css: 'table { border-spacing: 0; background: #fff } td { height: 60px; padding: 0 } .mark { width: 20px; height: 20px; background: #000 }',
        width: 64,
        height: 60,
      })
    );

    expect(pixel(10, 5)).toEqual({ r: 255, g: 255, b: 255, a: 255 });
    expect(pixel(10, 30)).toEqual({ r: 0, g: 0, b: 0, a: 255 });
  });

  it('renders the same input twice to identical bytes', async () => {
    const backend = createTakumiImageBackend();
    const first = await backend.png(input('.box { background: #ff0000; }'));
    const second = await backend.png(input('.box { background: #ff0000; }'));

    expect(first.equals(second)).toBe(true);
  });

  it('applies the stylesheet it is given', async () => {
    const backend = createTakumiImageBackend();
    const red = await backend.png(input('.box { background: #ff0000; }'));
    const blue = await backend.png(input('.box { background: #0000ff; }'));

    expect(red.equals(blue)).toBe(false);
  });

  it('decodes an indexed PNG’s transparency, so images differing only in alpha differ', async () => {
    const backend = createTakumiImageBackend();
    const halfRed = (shade: string): ImageInput => ({
      html: '<div class="shade"><div class="box"></div></div>',
      css: `.shade { width: 100%; height: 100%; background: ${shade} } .box { width: 50%; height: 100%; background: #ff0000 }`,
      width: 64,
      height: 32,
    });
    const [clear, shaded] = await Promise.all([
      backend.png(halfRed('transparent')),
      backend.png(halfRed('rgba(0, 0, 0, 0.5)')),
    ]);

    // Color type 3: both are indexed, with their alpha in `tRNS`.
    expect([clear.readUInt8(25), shaded.readUInt8(25)]).toEqual([3, 3]);
    const [clearPng, shadedPng] = [decodePng(clear), decodePng(shaded)];
    expect(clearPng.pixel(0, 0)).toEqual({ r: 0xff, g: 0, b: 0, a: 0xff });
    expect(clearPng.pixel(63, 0).a).toBe(0);
    expect(shadedPng.pixel(63, 0).a).toBeGreaterThan(0);
    expect(shadedPng.pixel(63, 0).a).toBeLessThan(0xff);
    expect(clearPng.pixels).not.toEqual(shadedPng.pixels);
  });

  it('preserves style end tags inside CSS', async () => {
    const backend = createTakumiImageBackend();
    const expected = await backend.png(input('.box { background: #ff0000; }'));
    const withStyleEndTag = await backend.png(
      input('.box { background: #ff0000; } /* </style> */')
    );

    expect(withStyleEndTag.equals(expected)).toBe(true);
  });

  it('zooms at devicePixelRatio without changing output dimensions', async () => {
    const backend = createTakumiImageBackend();
    const base = await backend.png(input('.box { background: #ff0000; }'));
    const higherDpr = await backend.png(
      input('.box { background: #ff0000; }'),
      { devicePixelRatio: 2 }
    );

    expect(higherDpr.readUInt32BE(16)).toBe(64);
    expect(higherDpr.readUInt32BE(20)).toBe(32);
    expect(higherDpr.equals(base)).toBe(false);
  });

  describe('scale', () => {
    const css = '.box { width: 40px; background: #ff0000; }';

    it.each([
      ['a plain stylesheet', css],
      ['universal padding', `* { padding: 4px } ${css}`],
      ['compounding em', `* { font-size: 1.5em } ${css}`],
      ['structural selectors', `:first-child { margin-left: 6px } ${css}`],
    ])(
      'multiplies the raster and keeps the layout under %s',
      async (_, sheet) => {
        const backend = createTakumiImageBackend();
        const scaled = await backend.png(input(sheet), { scale: 2 });
        const doubledViewport = await backend.png(
          { ...input(sheet), width: 128, height: 64 },
          { devicePixelRatio: 2 }
        );

        expect(scaled.readUInt32BE(16)).toBe(128);
        expect(scaled.readUInt32BE(20)).toBe(64);
        expect(decodePng(scaled).pixels).toEqual(
          decodePng(doubledViewport).pixels
        );
      }
    );

    describe.each([
      ['fixed in CSS pixels', (w: number, h: number) => `${w}px;height:${h}px`],
      ['sized to the viewport', () => '100%;height:100%'],
    ])('keeps a root %s whole', (_, size) => {
      it.each([
        [64, 32, 2],
        [63, 31, 1.5],
        [3, 100, 1.5],
        [101, 2000, 1.5],
      ])('at %d × %d, scale %d', async (width, height, scale) => {
        const edges: ImageInput = {
          html: `<div class="root" style="width:${size(width, height)}"><div class="bottom"></div><div class="right"></div></div>`,
          css: '.root { position: relative; background: #ff0000 } .bottom, .right { position: absolute; right: 0; bottom: 0; background: #0000ff } .bottom { left: 0; height: 1px } .right { top: 0; width: 1px }',
          width,
          height,
        };
        const png = decodePng(
          await createTakumiImageBackend().png(edges, { scale })
        );
        const isBlue = ({ r, b }: { r: number; b: number }) => b > r;

        expect(isBlue(png.pixel(0, png.height - 1))).toBe(true);
        expect(isBlue(png.pixel(png.width - 1, 0))).toBe(true);
      });
    });

    it('leaves the bytes unchanged at 1', async () => {
      const backend = createTakumiImageBackend();
      const base = await backend.png(input(css));
      const unscaled = await backend.png(input(css), { scale: 1 });

      expect(unscaled.equals(base)).toBe(true);
    });

    it.each([
      [63, 31, 95, 47],
      [3, 100, 5, 150],
    ])(
      'rounds %d × %d at 1.5 to %d × %d',
      async (width, height, rasterWidth, rasterHeight) => {
        const png = await createTakumiImageBackend().png(
          { ...input(css), width, height },
          { scale: 1.5 }
        );

        expect(png.readUInt32BE(16)).toBe(rasterWidth);
        expect(png.readUInt32BE(20)).toBe(rasterHeight);
      }
    );

    it('composes with devicePixelRatio', async () => {
      const backend = createTakumiImageBackend();
      const both = await backend.png(input(css), {
        scale: 2,
        devicePixelRatio: 2,
      });
      const doubledViewport = await backend.png(
        { ...input(css), width: 128, height: 64 },
        { devicePixelRatio: 4 }
      );

      expect(decodePng(both).pixels).toEqual(decodePng(doubledViewport).pixels);
    });

    it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
      'rejects %s',
      async (scale) => {
        await expect(
          createTakumiImageBackend().png(input(css), { scale })
        ).rejects.toThrow(RangeError);
      }
    );
  });

  describe('maxPixels', () => {
    const backend = createTakumiImageBackend({ maxPixels: 64 * 32 });

    it('draws a raster at the budget', async () => {
      const png = await backend.png(input('.box { background: #ff0000; }'));

      expect(png.readUInt32BE(16)).toBe(64);
      expect(png.readUInt32BE(20)).toBe(32);
    });

    it.each<[string, ImageInput, TakumiRenderOptions?]>([
      ['a fixed height', { ...input(''), height: 33 }],
      ['a scale', input(''), { scale: 1.1 }],
      [
        'a content height',
        {
          ...input(''),
          html: '<div style="height:33px"></div>',
          heightMode: 'content',
        },
      ],
    ])('rejects a raster over it from %s', async (_, image, options) => {
      await expect(backend.png(image, options)).rejects.toMatchObject({
        name: 'IsomerError',
        code: RASTER_OVER_BUDGET,
      });
    });

    it('measures a content height at the rounded raster width', async () => {
      // 64 × 1.1 rounds to 70, a 63.6px layout, so the two boxes wrap to 22 device rows.
      const image: ImageInput = {
        ...input(''),
        html:
          '<div style="display:flex;flex-wrap:wrap">' +
          '<div style="width:32px;height:10px"></div>'.repeat(2) +
          '</div>',
        heightMode: 'content',
      };

      await expect(
        createTakumiImageBackend({ maxPixels: 70 * 21 }).png(image, {
          scale: 1.1,
        })
      ).rejects.toMatchObject({ code: RASTER_OVER_BUDGET });
      const png = await createTakumiImageBackend({ maxPixels: 70 * 22 }).png(
        image,
        { scale: 1.1 }
      );
      expect(png.readUInt32BE(20)).toBe(22);
    });

    it.each([0, Number.NaN, Number.POSITIVE_INFINITY])(
      'rejects %s',
      (maxPixels) => {
        expect(() => createTakumiImageBackend({ maxPixels })).toThrow(
          RangeError
        );
      }
    );
  });

  it('accepts cacheMaxBytes and still renders correctly across repeats', async () => {
    const backend = createTakumiImageBackend({ cacheMaxBytes: 0 });
    const first = await backend.png(input('.box { background: #ff0000; }'));
    const second = await backend.png(input('.box { background: #ff0000; }'));

    expect(first.subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
    expect(first.equals(second)).toBe(true);
  });

  it('renders SVG from the same input', async () => {
    const svg = await createTakumiImageBackend().svg(
      input('.box { background: #ff0000; }')
    );

    expect(svg).toContain('<svg');
    expect(svg).toContain('width="64"');
  });

  it('registers a woff2 face without conversion', async () => {
    const file =
      require.resolve('@fontsource/inter/files/inter-latin-700-normal.woff2');
    const withFont = createTakumiImageBackend({
      fonts: [{ name: 'Inter', weight: 700, data: () => readFile(file) }],
    });

    const styled = await withFont.png(
      input('.box { font-family: Inter; font-weight: 700; }')
    );
    const fallback = await createTakumiImageBackend().png(
      input('.box { font-family: Inter; font-weight: 700; }')
    );

    expect(styled.equals(fallback)).toBe(false);
  });

  it('registers fonts once across renders', async () => {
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
    await backend.png(input('.box { font-family: Inter; }'));

    expect(reads).toBe(1);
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
      backend.png(input('.box { font-family: Inter; }'))
    ).rejects.toThrow('transient');
    const png = await backend.png(input('.box { font-family: Inter; }'));

    expect(png.subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
    expect(reads).toBe(2);
  });

  describe('heightMode content', () => {
    /** A padded card of `rows` 24px rows: 20 + 24 × rows tall. */
    const card = (
      rows: number,
      heightMode?: ImageInput['heightMode']
    ): ImageInput => ({
      html: `<div class="card">${'<div class="row"></div>'.repeat(rows)}</div>`,
      css: '.card { padding: 10px; background: #eeeeee } .row { height: 24px; background: #cc0000 }',
      width: 120,
      // The estimate a content frame would give: wrong on purpose.
      height: 500,
      ...(heightMode === undefined ? {} : { heightMode }),
    });
    const contentHeight = (rows: number) => 20 + 24 * rows;

    it.each([
      ['a short body', 1],
      ['a tall body', 40],
    ])('sizes the png to %s', async (_label, rows) => {
      const backend = createTakumiImageBackend();
      const png = await backend.png(card(rows, 'content'));
      const doubled = await backend.png(card(rows, 'content'), { scale: 2 });

      expect(png.readUInt32BE(16)).toBe(120);
      expect(png.readUInt32BE(20)).toBe(contentHeight(rows));
      expect(doubled.readUInt32BE(16)).toBe(240);
      expect(doubled.readUInt32BE(20)).toBe(2 * contentHeight(rows));
      // The last row reaches the bottom padding, and nothing is drawn past it.
      const { height, pixel } = decodePng(png);
      expect(pixel(60, height - 11)).toEqual({ r: 0xcc, g: 0, b: 0, a: 0xff });
      expect(pixel(60, height - 1)).toEqual({
        r: 0xee,
        g: 0xee,
        b: 0xee,
        a: 0xff,
      });
    });

    it('leaves a fixed input at its height', async () => {
      const backend = createTakumiImageBackend();
      const fixed = await backend.png(card(1, 'fixed'));
      const unstated = await backend.png(card(1));

      expect(fixed.readUInt32BE(20)).toBe(500);
      expect(unstated.equals(fixed)).toBe(true);
      await expect(backend.fit(card(1, 'fixed'))).resolves.toEqual(
        card(1, 'fixed')
      );
    });

    it('fits the height without drawing, matching the png', async () => {
      const backend = createTakumiImageBackend();
      const fitted = await backend.fit(card(3, 'content'));

      expect(fitted).toMatchObject({
        width: 120,
        height: contentHeight(3),
        heightMode: 'fixed',
      });
      const png = await backend.png(fitted);
      expect(png.equals(await backend.png(card(3, 'content')))).toBe(true);
    });

    it.each([
      ['0.5', { devicePixelRatio: 0.5 }],
      ['2', { devicePixelRatio: 2 }],
      ['2 at scale 2', { devicePixelRatio: 2, scale: 2 }],
    ])(
      'fits to the same png as a content-sized render at devicePixelRatio %s',
      async (_label, options) => {
        const backend = createTakumiImageBackend();
        const direct = await backend.png(card(3, 'content'), options);
        const fitted = await backend.png(
          await backend.fit(card(3, 'content'), options),
          options
        );

        expect(fitted.readUInt32BE(20)).toBe(direct.readUInt32BE(20));
        expect(fitted.equals(direct)).toBe(true);
      }
    );

    it('sizes the svg and the measured root to content', async () => {
      const backend = createTakumiImageBackend();
      const svg = await backend.svg(card(2, 'content'));
      const box = await backend.measure(card(2, 'content'));

      expect(svg).toContain(`height="${contentHeight(2)}"`);
      expect(box).toMatchObject({ width: 120, height: contentHeight(2) });
    });

    it('sizes every pdf page to the tallest page', async () => {
      const backend = createTakumiImageBackend();
      const deck: PdfInput = {
        pages: [{ html: card(1).html }, { html: card(4).html }],
        css: card(1).css,
        width: 120,
        height: 500,
        heightMode: 'content',
      };
      const fitted = await backend.fitPages(deck);
      const pdf = (await backend.pdf(deck)).toString('latin1');

      expect(fitted).toMatchObject({
        height: contentHeight(4),
        heightMode: 'fixed',
      });
      // Points are CSS px × 0.75.
      const boxes = [...pdf.matchAll(/MediaBox\s*\[([^\]]*)\]/g)].map(
        ([, box = '']) => box.trim().split(/\s+/).map(Number)
      );
      expect(boxes.length).toBeGreaterThan(0);
      for (const box of boxes) {
        expect(box).toEqual([0, 0, 90, contentHeight(4) * 0.75]);
      }
    });

    it('measures pdf pages inside the page block they are drawn in', async () => {
      const backend = createTakumiImageBackend();
      // Matches a card only once it sits inside the page block.
      const css = `${card(1).css} div > .card { padding-top: 100px }`;
      const fitted = await backend.fitPages({
        pages: [{ html: card(2).html }],
        css,
        width: 120,
        height: 500,
        heightMode: 'content',
      });

      // The 100px top padding replaces the card's 10px.
      expect(fitted.height).toBe(contentHeight(2) + 90);
    });
  });
});
