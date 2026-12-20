/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  parseStylesheetFileUrl,
  stylesheetFilesOf,
  stylesheetFilesProblems,
  stylesheetFileUrl,
} from './stylesheet_files';

describe('stylesheetFilesProblems', () => {
  it('accepts no list, paths, and light and dark pairs', () => {
    expect(stylesheetFilesProblems(undefined)).toEqual([]);
    expect(
      stylesheetFilesProblems(['./a.css', { light: 'l.css', dark: 'd.css' }])
    ).toEqual([]);
  });

  it('names a list that is not an array, and each entry that is not a path or a pair', () => {
    expect(stylesheetFilesProblems('./a.css')).toEqual([
      'stylesheetFiles must be an array of module paths, { light, dark } module paths, or { css }.',
    ]);
    expect(
      stylesheetFilesProblems(['./a.css', '', { light: 'l.css' }, 3])
    ).toEqual([
      'stylesheetFiles[1] must be a module path, { light, dark } module paths, or { css }.',
      'stylesheetFiles[2] must be a module path, { light, dark } module paths, or { css }.',
      'stylesheetFiles[3] must be a module path, { light, dark } module paths, or { css }.',
    ]);
  });
});

describe('stylesheetFilesOf', () => {
  it('gives a lone path to both color modes, in order', () => {
    expect(
      stylesheetFilesOf({
        stylesheetFiles: [{ light: 'l.css', dark: 'd.css' }, './a.css'],
      })
    ).toEqual([
      { light: 'l.css', dark: 'd.css' },
      { light: './a.css', dark: './a.css' },
    ]);
  });

  it('keeps CSS text as it is', () => {
    expect(
      stylesheetFilesOf({ stylesheetFiles: ['./a.css', { css: '.a {}' }] })
    ).toEqual([{ light: './a.css', dark: './a.css' }, { css: '.a {}' }]);
    expect(stylesheetFilesProblems([{ css: '' }])).toEqual([]);
    expect(stylesheetFilesProblems([{ css: 3 }])).toHaveLength(1);
  });

  it('takes none from a list with an invalid entry, so no index shifts', () => {
    expect(stylesheetFilesOf({ stylesheetFiles: [3, './a.css'] })).toEqual([]);
    expect(stylesheetFilesOf({})).toEqual([]);
  });
});

describe('stylesheetFileUrl', () => {
  it('reads back what it writes', () => {
    expect(stylesheetFileUrl(12, 'dark')).toBe('stylesheets/12-dark.css');
    expect(parseStylesheetFileUrl(stylesheetFileUrl(12, 'dark'))).toEqual({
      index: 12,
      theme: 'dark',
    });
  });

  it('reads nothing else', () => {
    for (const url of [
      'stylesheets/01-light.css',
      'stylesheets/1-dim.css',
      'stylesheets/../1-light.css',
      'stylesheets/1-light.css.map',
      'assets/1-light.css',
    ]) {
      expect(parseStylesheetFileUrl(url)).toBeUndefined();
    }
  });
});
