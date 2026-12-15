/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment node

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { devViteConfig, withImporters } from './dev_bundle';
import { loadVite } from './vite';

interface FakeModule {
  file: string;
  importers: Set<FakeModule>;
}

const fakeModule = (file: string, ...importers: FakeModule[]): FakeModule => ({
  file,
  importers: new Set(importers),
});

describe('withImporters', () => {
  it('walks every importer up to the roots, through shared and circular imports', () => {
    const config = fakeModule('config.ts');
    const pack = fakeModule('pack.ts', config);
    const theme = fakeModule('theme.ts', pack, config);
    const primitive = fakeModule('primitive.ts', pack);
    theme.importers.add(primitive);
    const unrelated = fakeModule('unrelated.ts');

    const files = [...withImporters([theme])].map(({ file }) => file);

    expect(files.sort()).toEqual(
      ['config.ts', 'pack.ts', 'primitive.ts', 'theme.ts'].sort()
    );
    expect(files).not.toContain(unrelated.file);
  });
});

describe('devViteConfig', () => {
  it('loads a `.peggy` grammar as an ES module, reloading it when its config changes', async () => {
    const root = realpathSync(
      mkdtempSync(join(tmpdir(), 'isomer-studio-dev-'))
    );
    const modules = await loadVite();
    const httpServer = createServer();
    try {
      writeFileSync(
        join(root, 'grammar.peggy'),
        'start = "a"+ { return text().length; }\nb = "b" { return "b"; }\n'
      );
      writeFileSync(
        join(root, 'entry.js'),
        "import { parse } from './grammar.peggy';\nexport const count = parse('aaaa');\nexport const parseB = () => parse('b', { startRule: 'b' });\n"
      );
      const configPath = join(root, 'isomer-studio.config.ts');
      writeFileSync(configPath, '');
      const vite = await modules.vite.createServer({
        ...devViteConfig({
          configPath,
          server: httpServer,
          onConfigChange: () => Promise.resolve(),
          modules,
        }),
        logLevel: 'silent',
      });
      try {
        const entry = join(root, 'entry.js');
        const before = (await vite.ssrLoadModule(entry)) as {
          count: number;
          parseB: () => string;
        };
        expect(before.count).toBe(4);
        expect(before.parseB).toThrow();

        const grammarConfig = join(root, 'grammar.peggy.config.json');
        writeFileSync(
          grammarConfig,
          JSON.stringify({ allowedStartRules: ['start', 'b'] })
        );
        vite.watcher.emit('change', grammarConfig);
        await vi.waitFor(async () => {
          const after = (await vite.ssrLoadModule(entry)) as {
            parseB: () => string;
          };
          expect(after.parseB()).toBe('b');
        });
      } finally {
        await vite.close();
      }
    } finally {
      httpServer.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
