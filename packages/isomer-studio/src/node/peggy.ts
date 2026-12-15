/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { generate, GrammarError, parser } from 'peggy';

import { moduleUrl } from './node_module.cjs';

export const PEGGY_FILE = /\.peggy$/;

/** A `.peggy` grammar as JavaScript, with the options in a sibling `<grammar>.config.json`, as Kibana's `@kbn/peggy` compiles it. */
export const compilePeggy = (
  path: string,
  format: 'commonjs' | 'es'
): string => {
  const configPath = `${path}.config.json`;
  const text = readFileSync(path, 'utf8');
  let options: object = {};
  if (existsSync(configPath)) {
    try {
      options = JSON.parse(readFileSync(configPath, 'utf8')) as object;
    } catch (error) {
      throw new Error(`${configPath}: ${String(error)}`, { cause: error });
    }
  }
  try {
    return generate(text, {
      ...options,
      format,
      grammarSource: path,
      output: 'source',
    });
  } catch (error) {
    throw new Error(
      error instanceof GrammarError || error instanceof parser.SyntaxError
        ? error.format([{ source: path, text }])
        : `${path}: ${String(error)}`,
      { cause: error }
    );
  }
};

interface CommonJsModule {
  _compile: (source: string, filename: string) => void;
}

type ExtensionHandler = (module: CommonJsModule, filename: string) => void;

let patched = false;

/** Lets `require` load `.peggy` grammars; Node hands unknown extensions, and `tsx`'s namespaced filenames, to the `.js` handler. */
export const patchPeggyRequire = (): void => {
  if (patched) {
    return;
  }
  patched = true;
  const extensions = (
    createRequire(moduleUrl)('node:module') as {
      _extensions: Record<string, ExtensionHandler>;
    }
  )._extensions;
  const js = extensions['.js'];
  if (js === undefined) {
    return;
  }
  extensions['.js'] = (module, filename) => {
    const [path = filename] = filename.split('?');
    if (!PEGGY_FILE.test(path)) {
      js(module, filename);
      return;
    }
    module._compile(compilePeggy(path, 'commonjs'), filename);
  };
};
