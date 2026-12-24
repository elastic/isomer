/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  checkReadmeSnippets,
  extractSnippets,
} from './check_readme_snippets.js';
import { repoRoot } from './workspace_packages.js';

describe('extractSnippets', () => {
  it('takes ts and tsx blocks with the line each starts on', () => {
    const markdown = [
      '# Title', //               1
      '', //                      2
      '```ts', //                 3
      'const a = 1;', //          4
      '```', //                   5
      '', //                      6
      '```tsx', //                7
      'const b = <p />;', //      8
      '```', //                   9
    ].join('\n');
    expect(extractSnippets(markdown)).toEqual([
      { lang: 'ts', line: 4, code: 'const a = 1;' },
      { lang: 'tsx', line: 8, code: 'const b = <p />;' },
    ]);
  });

  it('leaves out other languages and blocks marked no-check', () => {
    const markdown = [
      '```sh',
      'pnpm add @elastic/isomer-sdk',
      '```',
      '```ts no-check',
      'runtime.validate(composition);',
      '```',
      '```js',
      'const c = 3;',
      '```',
    ].join('\n');
    expect(extractSnippets(markdown)).toEqual([]);
  });

  it('reads a longer or tilde fence to its own close, and unindents a listed block', () => {
    const markdown = [
      '````ts',
      'const md = "```";',
      '```',
      '````',
      '1. Step',
      '   ~~~ts',
      '   const d = 4;',
      '   ~~~',
    ].join('\n');
    expect(extractSnippets(markdown)).toEqual([
      { lang: 'ts', line: 2, code: 'const md = "```";\n```' },
      { lang: 'ts', line: 7, code: 'const d = 4;' },
    ]);
  });
});

// Each README is written to its own folder in the repository, so the
// snippets' imports resolve as a package README's would.
/** @type {string[]} */
const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const readmeIn = (markdown) => {
  const cache = join(repoRoot, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true }); // absent on a fresh install
  const dir = mkdtempSync(join(cache, 'readme-test-'));
  made.push(dir);
  const file = join(dir, 'README.md');
  writeFileSync(file, markdown);
  return { dir, file };
};

// Each test compiles the workspace sources a snippet imports: seconds, not ms.
describe('checkReadmeSnippets', { timeout: 60_000 }, () => {
  it('passes a block that imports from the workspace', () => {
    const readme = readmeIn(
      [
        '# A package',
        '',
        '```ts',
        "import { serializeMarkdown, md } from '@elastic/isomer-sdk/markdown';",
        '',
        "const text: string = serializeMarkdown(md.paragraph('hi'));",
        '```',
      ].join('\n')
    );
    const errors = checkReadmeSnippets([readme]);
    expect([...errors]).toEqual([]);
    expect(errors.checked).toBe(1);
  });

  it('fails a block that does not typecheck, on its line in the README', () => {
    const readme = readmeIn(
      [
        '# A package', //                                          1
        '', //                                                     2
        '```ts', //                                                3
        "import { md } from '@elastic/isomer-sdk/markdown';", //  4
        '', //                                                     5
        'const count: number = md.paragraph("hi");', //           6
        '```', //                                                  7
      ].join('\n')
    );
    const errors = checkReadmeSnippets([readme]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/README\.md:6: TS2322: /);
  });

  it('checks two READMEs in one folder each on its own', () => {
    const bad = readmeIn('```ts\nconst n: number = "one";\n```\n');
    const good = { dir: bad.dir, file: join(bad.dir, 'README.fr.md') };
    writeFileSync(good.file, '```ts\nconst n: number = 1;\n```\n');
    const errors = checkReadmeSnippets([bad, good]);
    expect(errors.checked).toBe(2);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/README\.md:2: TS2322: /);
  });

  it('exits 1 from the command line on a README that fails, and 0 on one that passes', () => {
    const script = join(repoRoot, 'scripts', 'check_readme_snippets.js');
    const bad = readmeIn('```ts\nconst n: number = "one";\n```\n');
    const failed = spawnSync(process.execPath, [script, bad.file], {
      encoding: 'utf8',
    });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toMatch(/README\.md:2: TS2322: /);
    const good = readmeIn('```ts\nconst n: number = 1;\n```\n');
    expect(
      spawnSync(process.execPath, [script, good.file], { encoding: 'utf8' })
        .status
    ).toBe(0);
  });
});
