/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { Plugin as EsbuildPlugin } from 'esbuild';
import type { Plugin as VitePlugin } from 'vite';

import { isRecord } from '../model/is_record';

import { importNative } from './node_module.cjs';

interface SetupTransformInput {
  path: string;
  source: string;
}

interface SetupTransformResult {
  code: string;
  watchFiles?: readonly string[] | undefined;
}

type SetupTransform = (
  input: SetupTransformInput
) => string | SetupTransformResult | Promise<string | SetupTransformResult>;

export interface StudioSetup {
  transforms: Readonly<Record<string, SetupTransform>>;
  ssrNoExternal?: readonly string[] | undefined;
}

const isStudioSetup = (value: unknown): value is StudioSetup =>
  isRecord(value) &&
  isRecord(value.transforms) &&
  !Array.isArray(value.transforms) &&
  Object.entries(value.transforms).every(
    ([ext, transform]) =>
      /^\.[\w-]+$/.test(ext) && typeof transform === 'function'
  ) &&
  (value.ssrNoExternal === undefined ||
    (Array.isArray(value.ssrNoExternal) &&
      value.ssrNoExternal.every((name: unknown) => typeof name === 'string')));

export const loadStudioSetup = async (
  path: string | undefined
): Promise<StudioSetup | undefined> => {
  if (path === undefined) {
    return undefined;
  }
  try {
    const module: unknown = await importNative(pathToFileURL(path).href);
    const setup = isRecord(module) ? module.default : undefined;
    if (!isStudioSetup(setup)) {
      throw new Error(
        'Expected a default export with transforms keyed by extension and optional ssrNoExternal package names.'
      );
    }
    return setup;
  } catch (error) {
    throw new Error(
      `${path}: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      }
    );
  }
};

const transformFile = async (
  path: string,
  setup: StudioSetup
): Promise<{ code: string; watchFiles: string[] } | undefined> => {
  const extension = extname(path);
  const transform = Object.hasOwn(setup.transforms, extension)
    ? setup.transforms[extension]
    : undefined;
  if (transform === undefined) {
    return undefined;
  }
  const result = await transform({
    path,
    source: await readFile(path, 'utf8'),
  });
  const { code, watchFiles = [] } =
    typeof result === 'string' ? { code: result } : result;
  return {
    code,
    watchFiles: watchFiles.map((file) => resolve(dirname(path), file)),
  };
};

export const studioViteTransforms = (setup: StudioSetup): VitePlugin => ({
  name: 'isomer-studio-file-transforms',
  async load(id) {
    if (id.includes('?') || id.startsWith('\0')) {
      return undefined;
    }
    const transformed = await transformFile(id, setup);
    if (transformed === undefined) {
      return undefined;
    }
    for (const file of transformed.watchFiles) {
      this.addWatchFile(file);
    }
    return { code: transformed.code, moduleType: 'js' };
  },
});

export const studioEsbuildTransforms = (setup: StudioSetup): EsbuildPlugin => ({
  name: 'isomer-studio-file-transforms',
  setup(build) {
    const extensions = Object.keys(setup.transforms);
    if (extensions.length === 0) {
      return;
    }
    const filter = new RegExp(
      `\\.(${extensions.map((ext) => ext.slice(1)).join('|')})$`
    );
    build.onLoad({ filter, namespace: 'file' }, async ({ path }) => {
      const transformed = await transformFile(path, setup);
      return (
        transformed && {
          contents: transformed.code,
          loader: 'js',
          resolveDir: dirname(path),
          watchFiles: [path, ...transformed.watchFiles],
        }
      );
    });
  },
});
