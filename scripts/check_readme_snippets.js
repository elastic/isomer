/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Typechecks every ```ts and ```tsx block in README.md and packages/*/README.md
// against the workspace sources, as a reader would paste it. A block that is
// deliberately partial opts out with `no-check` in its info string.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { sourceAliases } from './source_aliases.js';
import { repoRoot, workspacePackages } from './workspace_packages.js';

/**
 * The checked blocks of one Markdown file: each fence whose info string starts
 * with `ts` or `tsx` and has no `no-check`.
 *
 * @param {string} markdown
 * @returns {Array<{ lang: 'ts' | 'tsx'; line: number; code: string }>}
 */
export const extractSnippets = (markdown) => {
  const lines = markdown.split(/\r?\n/);
  /** @type {Array<{ lang: 'ts' | 'tsx'; line: number; code: string }>} */
  const snippets = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^(\s*)(`{3,}|~{3,})\s*(\S*)(.*)$/.exec(lines[i] ?? '');
    if (open === null) {
      continue;
    }
    const [, indent = '', fence = '', lang = '', rest = ''] = open;
    const close = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
    let end = i + 1;
    while (end < lines.length && !close.test(lines[end] ?? '')) {
      end += 1;
    }
    if ((lang === 'ts' || lang === 'tsx') && !/\bno-check\b/.test(rest)) {
      snippets.push({
        lang,
        line: i + 2, // the block's first line, 1-based
        code: lines
          .slice(i + 1, end)
          .map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l))
          .join('\n'),
      });
    }
    i = end;
  }
  return snippets;
};

/** The READMEs checked by default: the repository's and each workspace package's. */
const defaultReadmes = () =>
  [
    { dir: repoRoot, file: join(repoRoot, 'README.md') },
    ...workspacePackages().map(({ dir }) => ({
      dir,
      file: join(dir, 'README.md'),
    })),
  ].filter(({ file }) => existsSync(file));

const compilerOptions = () => {
  const { config } = ts.readConfigFile(
    join(repoRoot, 'tsconfig.base.json'),
    ts.sys.readFile
  );
  const { options } = ts.convertCompilerOptionsFromJson(
    config.compilerOptions,
    repoRoot
  );
  return {
    ...options,
    noEmit: true,
    declaration: false,
    declarationMap: false,
    sourceMap: false,
    types: ['node'],
    // Each workspace package name resolves to its source, as in Vitest.
    paths: Object.fromEntries(
      // without `.ts`, which TypeScript would read as an import that names it
      sourceAliases().map(({ find, replacement }) => [
        find,
        [replacement.replace(/\.tsx?$/, '')],
      ])
    ),
  };
};

/**
 * Writes each snippet beside its README's package, so its imports resolve
 * from that package's dependencies, and typechecks them together.
 *
 * @param {Array<{ dir: string; file: string }>} [readmes] each README and the
 *   folder whose dependencies its snippets import from (default: all of them)
 * @returns {string[]} one line per error, as `README:line: message`
 */
export const checkReadmeSnippets = (readmes = defaultReadmes()) => {
  /** @type {Map<string, { readme: string; line: number }>} */
  const origin = new Map();
  /** @type {string[]} */
  const scratch = [];
  // Each README gets a folder of its own, even beside another in one directory.
  const cleared = new Set();
  for (const [index, { dir, file }] of readmes.entries()) {
    const root = join(dir, 'node_modules', '.cache', 'readme-snippets');
    if (!cleared.has(root)) {
      rmSync(root, { recursive: true, force: true });
      cleared.add(root);
    }
    const out = join(root, `readme${index + 1}`);
    mkdirSync(out, { recursive: true });
    scratch.push(out);
    extractSnippets(readFileSync(file, 'utf8')).forEach((snippet, n) => {
      const path = join(out, `block${n + 1}.${snippet.lang}`);
      // A block with no import or export would share the global scope.
      writeFileSync(path, `${snippet.code}\nexport {};\n`);
      origin.set(path, {
        readme: relative(repoRoot, file),
        line: snippet.line,
      });
    });
  }
  const program = ts.createProgram([...origin.keys()], compilerOptions());
  const errors = ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.file !== undefined && origin.has(d.file.fileName))
    .map((d) => {
      const at = /** @type {{ readme: string; line: number }} */ (
        origin.get(/** @type {ts.SourceFile} */ (d.file).fileName)
      );
      const { line } = /** @type {ts.SourceFile} */ (
        d.file
      ).getLineAndCharacterOfPosition(d.start ?? 0);
      const text = ts.flattenDiagnosticMessageText(d.messageText, '\n  ');
      return `${at.readme}:${at.line + line}: TS${d.code}: ${text}`;
    });
  return Object.assign(errors, { checked: origin.size, scratch });
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // README paths on the command line are checked alone, each beside itself.
  const named = process.argv.slice(2).map((file) => ({
    dir: dirname(resolve(file)),
    file: resolve(file),
  }));
  const errors = checkReadmeSnippets(named.length > 0 ? named : undefined);
  if (errors.length > 0) {
    console.error(errors.join('\n'));
    console.error(
      `README snippet check failed: ${errors.length} error(s) in ${errors.checked} block(s).`
    );
    process.exit(1);
  }
  console.log(
    `README snippet check passed: ${errors.checked} block(s) typecheck.`
  );
}
