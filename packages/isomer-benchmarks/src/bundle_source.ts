/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';

import { build, type Plugin } from 'esbuild';

const TYPESCRIPT = /\.[mc]?tsx?$/;

export const sourceImportPath = (
  specifier: string,
  importer: string,
  resolved: string
): string => {
  if (TYPESCRIPT.test(resolved) || /^[./]/.test(specifier)) {
    return resolved;
  }
  try {
    return createRequire(importer).resolve(specifier);
  } catch {
    return specifier;
  }
};

/**
 * Inlines what resolves to TypeScript and leaves everything else external by
 * its resolved absolute path, so each import loads the copy its own importer
 * resolves, wherever the bundle is written.
 */
const keepBuiltExternal = (resolved: (file: string) => void): Plugin => ({
  name: 'keep-built-external',
  setup: (esbuild) => {
    esbuild.onResolve({ filter: /.*/ }, async (args) => {
      if (args.pluginData === 'resolving' || args.kind === 'entry-point') {
        return undefined;
      }
      const found = await esbuild.resolve(args.path, {
        kind: args.kind,
        resolveDir: args.resolveDir,
        importer: args.importer,
        pluginData: 'resolving',
      });
      if (found.errors.length > 0) {
        return { errors: found.errors };
      }
      if (found.external) {
        return { path: args.path, external: true };
      }
      if (TYPESCRIPT.test(found.path)) {
        resolved(found.path);
        return found;
      }
      const importer =
        args.importer === '' || args.importer === '<stdin>'
          ? join(args.resolveDir, 'noop.js')
          : args.importer;
      const path = sourceImportPath(args.path, importer, found.path);
      if (isAbsolute(path)) {
        resolved(path);
      }
      return { path, external: true };
    });
  },
});

const sourceBuild = async ({
  entry,
  resolveDir,
  outfile,
}: {
  entry: string;
  resolveDir: string;
  outfile?: string;
}): Promise<string[]> => {
  const files = new Set<string>();
  const tsconfig = join(resolveDir, 'tsconfig.json');
  await build({
    stdin: {
      contents: `module.exports = require(${JSON.stringify(entry)});`,
      resolveDir,
      loader: 'js',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    ...(existsSync(tsconfig) ? { tsconfig } : {}),
    ...(outfile === undefined ? {} : { outfile }),
    write: outfile !== undefined,
    logLevel: 'silent',
    plugins: [keepBuiltExternal((file) => files.add(file))],
  });
  return [...files];
};

export const sourceEntryFiles = (options: {
  entry: string;
  resolveDir: string;
}): Promise<string[]> => sourceBuild(options);

/** Bundles `entry`, resolved from `resolveDir`, to one CommonJS file at `outfile`. */
export const bundleSourceEntry = async (options: {
  entry: string;
  resolveDir: string;
  outfile: string;
}): Promise<void> => {
  await sourceBuild(options);
};
