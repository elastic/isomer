/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const EXPORT_BLOCK = /export\s+(?:type\s+)?\{([^}]*)\}/g;

/** Every name an entry re-exports, as the consumer sees it. */
const exportedNames = (source: string): string[] =>
  [...source.matchAll(EXPORT_BLOCK)].flatMap(([, body = '']) =>
    body
      .split(',')
      .map((entry) => entry.trim().replace(/^type\s+/, ''))
      .filter(Boolean)
      .map((entry) => entry.split(/\s+as\s+/).at(-1) ?? entry)
  );

describe('docs/api.md', () => {
  it.each(['./index.ts', './core.ts', './html.ts', './snapshot.ts'])(
    'names every export of %s',
    (entry) => {
      const names = exportedNames(
        readFileSync(fileURLToPath(new URL(entry, import.meta.url)), 'utf8')
      );
      const page = readFileSync(
        fileURLToPath(new URL('../../../docs/runtime/api.md', import.meta.url)),
        'utf8'
      );

      expect(names.length).toBeGreaterThan(0);
      const missing = names.filter((name) => !page.includes(`\`${name}\``));
      expect(missing).toEqual([]);
    }
  );
});
