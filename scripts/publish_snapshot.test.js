/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

import semver from 'semver';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  publishSnapshot,
  shipsSinceNext,
  snapshotBase,
  snapshotVersion,
} from './publish_snapshot.js';
import { shipsSince } from './semantic_release_workspace.js';

const SHA = '1f6b018e0c2d4e6f8a0b1c2d3e4f5a6b7c8d9e0f';
const SNAPSHOT = '0.4.1-main.20261020203334.g1f6b018';

const pkg = (folder, manifest) => ({
  dir: `/repo/packages/${folder}`,
  folder,
  manifest: { version: '0.0.0-development', ...manifest },
});

const packages = [
  pkg('isomer-image-takumi', { name: '@elastic/isomer-image-takumi' }),
  pkg('isomer-primitives-slides', {
    name: '@elastic/isomer-primitives-slides',
    private: true,
  }),
  pkg('isomer-runtime', {
    name: '@elastic/isomer-runtime',
    peerDependencies: { '@elastic/isomer-sdk': 'workspace:^' },
  }),
  pkg('isomer-sdk', { name: '@elastic/isomer-sdk' }),
  pkg('isomer-studio', {
    name: '@elastic/isomer-studio',
    dependencies: {
      '@elastic/isomer-image-takumi': 'workspace:*',
      react: '^18.2.0',
    },
    peerDependencies: {
      '@elastic/isomer-runtime': 'workspace:^',
      '@elastic/isomer-sdk': 'workspace:^',
    },
  }),
];

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal()),
  writeFileSync: vi.fn(),
}));
vi.mock('./semantic_release_workspace.js', async (importOriginal) => ({
  ...(await importOriginal()),
  shipsSince: vi.fn(() => false),
}));
vi.mock('./workspace_packages.js', () => ({
  repoRoot: '/repo',
  workspacePackages: vi.fn(() => packages),
}));
vi.spyOn(console, 'log').mockImplementation(() => {});

beforeEach(() => {
  vi.mocked(execFileSync).mockImplementation((command, args) => {
    if (command === 'git') {
      return {
        // `git tag --sort=-v:refname` lists a non-version tag first.
        tag: 'vega-final\nv0.4.0\nv0.3.9\n',
        'rev-parse': `${SHA}\n`,
        show: '2026-10-20T16:33:34-04:00\n',
      }[args[0]];
    }
    return '';
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const publishCalls = () =>
  vi.mocked(execFileSync).mock.calls.filter(([command]) => command === 'pnpm');

const written = () =>
  Object.fromEntries(
    vi
      .mocked(writeFileSync)
      .mock.calls.map(([path, text]) => [path, JSON.parse(text).version])
  );

describe('publishSnapshot', () => {
  it('publishes the workspace under next; pnpm skips private and already-published packages', () => {
    publishSnapshot({ dryRun: false });
    const [[, args, options]] = publishCalls();
    expect(args).toEqual([
      '-r',
      'publish',
      '--access',
      'public',
      '--tag',
      'next',
      '--no-git-checks',
    ]);
    expect(options).toMatchObject({ cwd: '/repo' });
  });

  it('versions every workspace package as the snapshot, so workspace ranges resolve within the set', () => {
    publishSnapshot({ dryRun: false });
    expect(new Set(Object.values(written()))).toEqual(new Set([SNAPSHOT]));
    expect(Object.keys(written())).toHaveLength(packages.length);
  });

  it('passes --dry-run to pnpm publish', () => {
    publishSnapshot({ dryRun: true });
    expect(publishCalls()[0][1].at(-1)).toBe('--dry-run');
  });
});

describe('snapshotVersion', () => {
  const version = (overrides) =>
    snapshotVersion({
      releaseTag: 'v0.4.0',
      sha: SHA,
      time: '2026-10-20T16:33:34-04:00',
      ...overrides,
    });

  it('is a prerelease of the next patch, stamped with the UTC commit time', () => {
    expect(version()).toBe(SNAPSHOT);
  });

  it('is valid semver even for an all-digit sha with a leading zero', () => {
    expect(semver.valid(version({ sha: '0123456789' }))).not.toBeNull();
  });

  it('sorts after its release and before the next one, by commit time', () => {
    const later = version({ time: '2026-10-21T00:00:00Z' });
    expect(semver.gt(version(), '0.4.0')).toBe(true);
    expect(semver.lt(later, '0.4.1')).toBe(true);
    expect(semver.gt(later, version())).toBe(true);
  });

  it('stays out of the release range consumers install', () => {
    expect(semver.satisfies(version(), '^0.4.0')).toBe(false);
  });

  it('refuses a tag that is not a release', () => {
    expect(() => version({ releaseTag: 'v0.4.0-beta.1' })).toThrow(
      'not a release tag'
    );
  });
});

describe('snapshotBase', () => {
  it('is the sha every next version was built from', () => {
    expect(snapshotBase([SNAPSHOT, SNAPSHOT])).toBe('1f6b018');
  });

  it('is undefined when a package has no next version, or they disagree', () => {
    expect(snapshotBase([SNAPSHOT, undefined])).toBeUndefined();
    expect(
      snapshotBase([SNAPSHOT, '0.4.1-main.20261021000000.g2a7c129'])
    ).toBeUndefined();
    expect(snapshotBase(['0.4.0'])).toBeUndefined();
  });

  it('is undefined when versions share a sha but not a release, as after a partial publish', () => {
    expect(
      snapshotBase([SNAPSHOT, '0.5.1-main.20261020203334.g1f6b018'])
    ).toBeUndefined();
  });
});

describe('shipsSinceNext', () => {
  const FULL = '1f6b018aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

  /** npm's `next` per package name, and whether `HEAD` is an ancestor of `@next`'s commit. */
  const given = ({ next = {}, headInNext = false, known = true }) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const name = decodeURIComponent(
          /package\/(.+)\/dist-tags/.exec(url)[1]
        );
        return name in next
          ? { ok: true, status: 200, json: async () => ({ next: next[name] }) }
          : { ok: false, status: 404 };
      })
    );
    vi.mocked(execFileSync).mockImplementation((_command, args) => {
      if (args[0] === 'rev-parse') {
        if (!known) {
          throw Object.assign(new Error('unknown'), { status: 1 });
        }
        return `${FULL}\n`;
      }
      if (args[0] === 'merge-base') {
        if (!headInNext) {
          throw Object.assign(new Error('not an ancestor'), { status: 1 });
        }
        return '';
      }
      return '';
    });
  };

  const all = (version) => ({
    '@elastic/isomer-image-takumi': version,
    '@elastic/isomer-runtime': version,
    '@elastic/isomer-sdk': version,
    '@elastic/isomer-studio': version,
  });

  it('judges HEAD against the commit @next was built from, not the previous push', async () => {
    given({ next: all(SNAPSHOT) });
    vi.mocked(shipsSince).mockReturnValueOnce(true);
    await expect(shipsSinceNext()).resolves.toBe(true);
    expect(shipsSince).toHaveBeenCalledWith(FULL);
    expect(
      vi
        .mocked(execFileSync)
        .mock.calls.find(([, args]) => args[0] === 'rev-parse')[1]
    ).toContain('1f6b018^{commit}');
  });

  it('does not ship when nothing published changed since @next', async () => {
    given({ next: all(SNAPSHOT) });
    await expect(shipsSinceNext()).resolves.toBe(false);
  });

  it('does not ship a HEAD @next already contains, so a late run cannot move next back', async () => {
    given({ next: all(SNAPSHOT), headInNext: true });
    vi.mocked(shipsSince).mockReturnValueOnce(true);
    await expect(shipsSinceNext()).resolves.toBe(false);
  });

  it('ships when a published package has no next version, or its commit is unknown', async () => {
    const { '@elastic/isomer-studio': _, ...rest } = all(SNAPSHOT);
    given({ next: rest });
    await expect(shipsSinceNext()).resolves.toBe(true);
    given({ next: all(SNAPSHOT), known: false });
    await expect(shipsSinceNext()).resolves.toBe(true);
    expect(shipsSince).not.toHaveBeenCalled();
  });

  it('asks npm only for packages that publish', async () => {
    given({ next: all(SNAPSHOT) });
    await shipsSinceNext();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContainEqual(
      expect.stringContaining('primitives-slides')
    );
  });

  it('fails rather than shipping when npm errors', async () => {
    given({});
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 503 });
    await expect(shipsSinceNext()).rejects.toThrow('npm answered 503');
  });
});
