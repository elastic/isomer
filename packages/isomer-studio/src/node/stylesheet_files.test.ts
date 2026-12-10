/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** @vitest-environment node */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  readStylesheetFiles,
  readStylesheetFilesOnce,
} from './stylesheet_files';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'isomer-studio-css-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('readStylesheetFiles', () => {
  it("reads each color mode's files and keeps CSS text, in order", () => {
    writeFileSync(join(dir, 'light.css'), '.light {}');
    writeFileSync(join(dir, 'dark.css'), '.dark {}');
    writeFileSync(join(dir, 'both.css'), '.both {}');

    expect(
      readStylesheetFiles(
        {
          stylesheetFiles: [
            { light: './light.css', dark: './dark.css' },
            { css: '.rules {}' },
            './both.css',
          ],
        },
        join(dir, 'isomer-studio.config.ts')
      )
    ).toEqual({
      light: '.light {}\n.rules {}\n.both {}',
      dark: '.dark {}\n.rules {}\n.both {}',
    });
  });

  it('reads once for a build, which a later edit leaves alone', () => {
    const file = join(dir, 'theme.css');
    writeFileSync(file, '.first {}');
    const css = readStylesheetFilesOnce(
      { stylesheetFiles: ['./theme.css'] },
      join(dir, 'isomer-studio.config.ts')
    );
    writeFileSync(file, '.edited {}');
    expect(css()).toEqual({ light: '.first {}', dark: '.first {}' });
  });

  it('reads nothing without stylesheet files', () => {
    expect(
      readStylesheetFiles({}, join(dir, 'isomer-studio.config.ts'))
    ).toEqual({ light: '', dark: '' });
  });
});
