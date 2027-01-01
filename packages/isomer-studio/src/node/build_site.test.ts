/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment node

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { componentsPack } from '../fixtures/components_pack';
import { stylesheetFileUrl } from '../model/stylesheet_files';

import {
  BUILD_MARKER,
  prepareOut,
  prerenderPngs,
  writeStylesheetFiles,
} from './build_site';

let out: string;

beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'isomer-studio-out-'));
});

afterEach(() => {
  rmSync(out, { force: true, recursive: true });
});

describe('prepareOut', () => {
  it('refuses a non-empty directory with an index.html but no build marker', () => {
    writeFileSync(join(out, 'index.html'), '<!doctype html>');
    writeFileSync(join(out, 'about.html'), '<!doctype html>');

    expect(() => prepareOut(out)).toThrow(
      'is not empty and holds no Studio build'
    );
    expect(readdirSync(out).sort()).toEqual(['about.html', 'index.html']);
  });

  it('clears a previous build and marks the new one', () => {
    writeFileSync(join(out, BUILD_MARKER), '');
    writeFileSync(join(out, 'stale.js'), '');

    prepareOut(out);

    expect(readdirSync(out)).toEqual([BUILD_MARKER]);
  });

  it('creates and marks a directory that does not exist', () => {
    const fresh = join(out, 'site');

    prepareOut(fresh);

    expect(existsSync(join(fresh, BUILD_MARKER))).toBe(true);
  });
});

describe('writeStylesheetFiles', () => {
  it("writes each entry's CSS for both color modes where the browser fetches it", () => {
    const src = join(out, 'src');
    mkdirSync(src);
    writeFileSync(join(src, 'light.css'), '.light {}');
    writeFileSync(join(src, 'dark.css'), '.dark {}');
    writeFileSync(join(src, 'both.css'), '.both {}');
    const site = join(out, 'site');

    writeStylesheetFiles(
      {
        stylesheetFiles: [
          { light: './light.css', dark: './dark.css' },
          './both.css',
        ],
      },
      join(src, 'isomer-studio.config.ts'),
      site
    );

    const read = (index: number, theme: 'light' | 'dark') =>
      readFileSync(join(site, stylesheetFileUrl(index, theme)), 'utf8');
    expect([read(0, 'light'), read(0, 'dark')]).toEqual([
      '.light {}',
      '.dark {}',
    ]);
    expect([read(1, 'light'), read(1, 'dark')]).toEqual([
      '.both {}',
      '.both {}',
    ]);
  });

  it('writes nothing without stylesheet files, or for CSS text', () => {
    writeStylesheetFiles({}, join(out, 'isomer-studio.config.ts'), out);
    writeStylesheetFiles(
      { stylesheetFiles: [{ css: '.rules {}' }] },
      join(out, 'isomer-studio.config.ts'),
      out
    );
    expect(existsSync(join(out, 'stylesheets'))).toBe(false);
  });
});

describe('prerenderPngs', () => {
  it('reports an example the composer rejects and prerenders the rest', async () => {
    const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
      packs: [componentsPack],
    });
    const { manifest, failures } = await prerenderPngs(
      {
        runtime,
        compose: (nodes, { theme }) => {
          if (nodes.some(({ type }) => type === 'callout')) {
            throw new Error('No callouts here.');
          }
          return { type: 'composition', body: [...nodes], theme };
        },
      },
      () => Promise.resolve(Buffer.from('png')),
      out
    );

    expect(failures.length).toBeGreaterThan(0);
    expect(
      failures.every(
        (failure) =>
          failure.startsWith('callout › ') &&
          failure.endsWith(': No callouts here.')
      )
    ).toBe(true);
    const primitives = new Set(
      Object.values(manifest.entries).map(({ primitive }) => primitive)
    );
    expect(primitives.has('callout')).toBe(false);
    expect(primitives.has('divider')).toBe(true);
  });
});
