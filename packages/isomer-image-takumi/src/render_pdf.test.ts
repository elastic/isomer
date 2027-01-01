/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import {
  createTakumiImageBackend,
  type PdfInput,
  type TakumiPdfBackend,
} from './backend';
import { type PdfRuntime, renderPdf } from './render_pdf';

/** Stands in for `IsomerRuntime`: validates by a fixed rule, renders one box per composition. */
const runtimeReturning = (
  validation: (composition: unknown) => { valid: boolean; errors: [] },
  seen: (options: unknown) => void = () => undefined
): PdfRuntime => ({
  validate: (composition) => ({ ...validation(composition), composition }),
  surfaces: {
    snapshot: {
      renderPages: (compositions, options) => {
        seen(options);
        return {
          pages: compositions.map((_composition, index) => ({
            html: `<div class="box">Page ${index}</div>`,
          })),
          css: '.box { background: #ff0000; }',
          width: 64,
          height: 32,
        };
      },
    },
  },
});

const valid = () => ({ valid: true, errors: [] as [] });

describe('renderPdf', () => {
  it('takes a custom backend with only pdf', async () => {
    const takumi = createTakumiImageBackend();
    const backend: TakumiPdfBackend = {
      pdf: (input, options) => takumi.pdf(input, options),
    };

    const result = await renderPdf(
      runtimeReturning(valid),
      [{ type: 'composition' }, { type: 'composition' }],
      backend
    );

    expect(result.pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(result.pdf.toString('latin1')).toMatch(/\/Count 2\b/);
    expect(result).toMatchObject({ pageCount: 2, width: 64, height: 32 });
  });

  it('draws the copies validation checked', async () => {
    let drawn: readonly unknown[] = [];
    const runtime: PdfRuntime = {
      validate: (composition) => ({
        valid: true,
        errors: [],
        composition: { copy: composition },
      }),
      surfaces: {
        snapshot: {
          renderPages: (compositions) => {
            drawn = compositions;
            return {
              pages: compositions.map(() => ({ html: '<div>Ag</div>' })),
              css: '',
              width: 64,
              height: 32,
            };
          },
        },
      },
    };
    const deck = [
      { type: 'composition' },
      { type: 'composition', title: 'two' },
    ];

    const result = await renderPdf(runtime, deck, createTakumiImageBackend());

    expect(drawn).toEqual(deck.map((composition) => ({ copy: composition })));
    expect(result.validations).toEqual([
      { valid: true, errors: [] },
      { valid: true, errors: [] },
    ]);
  });

  it('throws rather than draw a page the runtime returned no copy of', async () => {
    let drawn = false;
    const runtime: PdfRuntime = {
      validate: (composition) => ({
        valid: true,
        errors: [],
        composition: (composition as { title?: string }).title
          ? undefined
          : composition,
      }),
      surfaces: {
        snapshot: {
          renderPages: () => {
            drawn = true;
            return { pages: [], css: '', width: 1, height: 1 };
          },
        },
      },
    };

    await expect(
      renderPdf(
        runtime,
        [{ type: 'composition' }, { type: 'composition', title: 'unchecked' }],
        createTakumiImageBackend()
      )
    ).rejects.toThrow(
      'renderPdf: runtime.validate returned no checked composition'
    );
    expect(drawn).toBe(false);
  });

  it('renders every composition and reports each validation in order', async () => {
    const invalid = { type: 'composition', title: 'broken' };
    const runtime = runtimeReturning((composition) =>
      composition === invalid
        ? { valid: false, errors: [] }
        : { valid: true, errors: [] }
    );

    const result = await renderPdf(
      runtime,
      [{ type: 'composition' }, invalid],
      createTakumiImageBackend()
    );

    expect(result.pageCount).toBe(2);
    expect(result.validations.map(({ valid: ok }) => ok)).toEqual([
      true,
      false,
    ]);
  });

  it('forwards snapshot options and collects rather than throws', async () => {
    let seenSnapshotOptions: unknown;
    let seenInput: PdfInput | undefined;
    const backend: TakumiPdfBackend = {
      pdf: (input) => {
        seenInput = input;
        return Promise.resolve(Buffer.alloc(0));
      },
    };

    await renderPdf(
      runtimeReturning(valid, (options) => {
        seenSnapshotOptions = options;
      }),
      [{ type: 'composition' }],
      backend,
      { snapshot: { frame: 'card' }, metadata: { title: 'Deck' } }
    );

    expect(seenSnapshotOptions).toMatchObject({
      frame: 'card',
      onValidationError: 'collect',
    });
    expect(seenInput).toMatchObject({ width: 64, height: 32 });
    expect(seenInput?.pages).toHaveLength(1);
  });

  it('reports the tallest page as the height under a content-sized frame', async () => {
    const runtime: PdfRuntime = {
      validate: (composition) => ({ valid: true, errors: [], composition }),
      surfaces: {
        snapshot: {
          renderPages: (compositions) => ({
            pages: compositions.map((_composition, index) => ({
              html: `<div class="card">${'<div class="row"></div>'.repeat(index + 1)}</div>`,
            })),
            css: '.card { padding: 10px } .row { height: 24px }',
            width: 64,
            height: 400,
            heightMode: 'content',
          }),
        },
      },
    };

    const result = await renderPdf(
      runtime,
      [
        { type: 'composition' },
        { type: 'composition' },
        { type: 'composition' },
      ],
      createTakumiImageBackend()
    );

    expect(result).toMatchObject({ pageCount: 3, width: 64, height: 92 });
    expect(result.pdf.toString('latin1')).toMatch(
      /MediaBox\s*\[\s*0\s+0\s+48(?:\.0+)?\s+69(?:\.0+)?\s*\]/
    );
  });

  it('reads each lazy image once under a content-sized frame', async () => {
    const src = 'https://example.invalid/logo.png';
    const runtime: PdfRuntime = {
      validate: (composition) => ({ valid: true, errors: [], composition }),
      surfaces: {
        snapshot: {
          renderPages: (compositions) => ({
            pages: compositions.map(() => ({
              html: `<img src="${src}" width="16" height="16"/>`,
            })),
            css: '',
            width: 64,
            height: 400,
            heightMode: 'content',
          }),
        },
      },
    };
    let reads = 0;
    const loader = {
      src,
      bytes: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64'
      ),
      data() {
        reads += 1;
        return this.bytes;
      },
    };
    const backend = createTakumiImageBackend();

    await renderPdf(runtime, [{}, {}, {}], backend, {
      images: [loader],
    });
    await backend.close();

    expect(reads).toBe(1);
  });
});
