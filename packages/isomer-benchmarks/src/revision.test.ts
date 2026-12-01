/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { revision } from './revision';

const FILES = [
  'packages/isomer-benchmarks/baselines/load.json',
  'packages/isomer-benchmarks/docs/results.md',
  'docs/benchmarks/results.md',
  'docs/benchmarks/config.cjs',
  'packages/isomer-benchmarks/cli/run.cjs',
];

describe('revision', () => {
  const repo = mkdtempSync(join(tmpdir(), 'isomer-revision-'));
  afterAll(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8' }
    );
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  };
  git('init', '-q');
  FILES.forEach((file) => write(file, 'a'));
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  beforeEach(() => git('checkout', '-q', '--', '.'));

  it('is clean when only the benchmark outputs changed', () => {
    FILES.slice(0, 3).forEach((file) => write(file, 'b'));
    expect(revision(repo).uncommitted).toBe(false);
  });

  it.each(FILES.slice(3))('counts a change to %s', (file) => {
    write(file, 'b');
    expect(revision(repo).uncommitted).toBe(true);
  });

  it('names no state outside a repository', () => {
    const outside = mkdtempSync(join(tmpdir(), 'isomer-no-repo-'));
    try {
      expect(revision(outside)).toEqual({ commit: null });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('does not attribute an archive to its enclosing repository', () => {
    const archive = join(repo, 'archive');
    mkdirSync(archive, { recursive: true });
    expect(revision(archive)).toEqual({ commit: null });
  });

  it("throws with Git's message when the checkout's state can't be read", () => {
    const index = join(repo, '.git/index');
    const kept = readFileSync(index);
    writeFileSync(index, 'not an index');
    try {
      expect(() => revision(repo)).toThrow(/^git status failed in [^\n]+:\n\S/);
    } finally {
      writeFileSync(index, kept);
    }
  });

  it.skipIf(process.platform === 'win32')(
    "throws with Git's message when `.git` is a symlink to nothing",
    () => {
      const broken = mkdtempSync(join(tmpdir(), 'isomer-dangling-'));
      try {
        symlinkSync(join(broken, 'gone'), join(broken, '.git'));
        expect(() => revision(broken)).toThrow(
          /^git rev-parse HEAD failed in [^\n]+:\n\S/
        );
      } finally {
        rmSync(broken, { recursive: true, force: true });
      }
    }
  );

  it("throws with Git's message when a checkout's commit can't be read", () => {
    const empty = mkdtempSync(join(tmpdir(), 'isomer-unborn-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: empty });
      expect(() => revision(empty)).toThrow(
        /^git rev-parse HEAD failed in [^\n]+:\n\S/
      );
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
