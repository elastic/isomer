/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  analyzeCommits,
  BUILD_INPUTS,
  distTagOf,
  publish,
  publishedFolders,
  recordResult,
  shipsChange,
  shipsSince,
  verifyRelease,
} from './semantic_release_workspace.js';
import { repoRoot, workspacePackages } from './workspace_packages.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

afterEach(() => vi.clearAllMocks());

describe('publish', () => {
  const published = (tags, nextRelease) => {
    vi.mocked(execFileSync).mockImplementation((command) =>
      command === 'git' ? tags.join('\n') : ''
    );
    publish({}, { nextRelease });
    return vi
      .mocked(execFileSync)
      .mock.calls.filter(([command]) => command === 'pnpm');
  };

  it('publishes the workspace under latest', () => {
    expect(
      published(['v0.7.0', 'v0.6.1'], { gitTag: 'v0.7.0', channel: undefined })
    ).toStrictEqual([
      [
        'pnpm',
        [
          '-r',
          'publish',
          '--access',
          'public',
          '--tag',
          'latest',
          '--no-git-checks',
        ],
        { stdio: 'inherit', cwd: repoRoot },
      ],
    ]);
  });

  const tagOf = (calls) =>
    calls.map(([, args]) => args[args.indexOf('--tag') + 1]);

  it('publishes a maintenance patch under latest while it is the highest release', () => {
    expect(
      tagOf(
        published(['v0.6.2', 'v0.6.1', 'vega-final'], {
          gitTag: 'v0.6.2',
          channel: 'maintenance-0.6',
        })
      )
    ).toStrictEqual(['latest']);
  });

  it('publishes a maintenance patch below a later release under its channel', () => {
    expect(
      tagOf(
        published(['v0.7.0', 'v0.6.2', 'v0.6.1'], {
          gitTag: 'v0.6.2',
          channel: 'maintenance-0.6',
        })
      )
    ).toStrictEqual(['maintenance-0.6']);
  });
});

describe('distTagOf', () => {
  it.each([
    [{ gitTag: 'v0.7.0', version: '0.7.0', channel: null }, 'v0.7.0', 'latest'],
    [{ gitTag: 'v0.6.2', version: '0.6.2', channel: null }, 'v0.6.2', 'latest'],
    [
      { gitTag: 'v0.6.3', version: '0.6.3', channel: 'maintenance-0.6' },
      'v0.7.0',
      'maintenance-0.6',
    ],
    // A maintenance branch that ran as the only release branch, overtaken by a release from main.
    [
      { gitTag: 'v0.7.2', version: '0.7.2', channel: null },
      'v0.8.0',
      'maintenance-0.7',
    ],
  ])(
    '%j with highest release %s publishes under %s',
    (release, highest, tag) => {
      expect(distTagOf(release, highest)).toBe(tag);
    }
  );
});

describe('release result', () => {
  const resultFile = () => {
    const path = join(mkdtempSync(join(tmpdir(), 'release-result-')), 'r.json');
    vi.stubEnv('RELEASE_RESULT', path);
    return () => JSON.parse(readFileSync(path, 'utf8'));
  };
  afterEach(() => vi.unstubAllEnvs());

  it.each([true, false])(
    'records the mode and no version from analyzeCommits when dryRun is %s',
    async (dryRun) => {
      const read = resultFile();
      vi.mocked(execFileSync).mockReturnValue('');
      await analyzeCommits(
        { preset: 'angular' },
        {
          cwd: repoRoot,
          options: { dryRun },
          commits: [],
          lastRelease: {},
          logger: { log: () => {} },
        }
      );
      expect(read()).toStrictEqual({ dryRun, version: null });
    }
  );

  it('adds the version from verifyRelease, and published only once publish has published', () => {
    const read = resultFile();
    recordResult({ dryRun: false, version: null });
    verifyRelease(
      {},
      { branch: { name: '0.6' }, nextRelease: { version: '0.6.2' } }
    );
    expect(read()).toStrictEqual({
      dryRun: false,
      version: '0.6.2',
      published: false,
    });

    vi.mocked(execFileSync).mockImplementation((command) => {
      if (command === 'pnpm') {
        throw new Error('E404');
      }
      return 'v0.6.2';
    });
    expect(() => publish({}, { nextRelease: { gitTag: 'v0.6.2' } })).toThrow(
      'E404'
    );
    expect(read().published).toBe(false);

    vi.mocked(execFileSync).mockImplementation((command) =>
      command === 'git' ? 'v0.6.2' : ''
    );
    publish({}, { nextRelease: { gitTag: 'v0.6.2' } });
    expect(read().published).toBe(true);
  });
});

describe('verifyRelease', () => {
  const verify = (name, version) => () =>
    verifyRelease({}, { branch: { name }, nextRelease: { version } });

  it.each([
    ['0.6', '0.6.2'],
    ['main', '0.7.0'],
  ])('lets %s release %s', (name, version) => {
    expect(verify(name, version)).not.toThrow();
  });

  it.each([
    ['0.6', '0.7.0'],
    ['0.6', '1.0.0'],
    ['0.6', '0.60.0'],
  ])('stops %s releasing %s', (name, version) => {
    expect(verify(name, version)).toThrow(`not a patch to ${name}`);
  });
});

describe('shipsSince', () => {
  it('ships when the revision is empty or unknown', () => {
    vi.mocked(execFileSync).mockImplementation(() => {
      throw new Error('missing');
    });
    expect(shipsSince('')).toBe(true);
    expect(shipsSince('0000000000000000000000000000000000000000')).toBe(true);
  });
});

const FOLDERS = ['isomer-runtime', 'isomer-sdk'];

const pkg = (folder, isPrivate) => ({
  folder,
  manifest: isPrivate ? { private: true } : {},
});

const ships = (files, roots = {}) =>
  shipsChange(files, FOLDERS, (file, side) => roots[file]?.[side]);

describe('shipsChange', () => {
  it.each([
    ['a build input', ['tsconfig.base.json']],
    [
      'a published file among others',
      ['docs/index.md', 'packages/isomer-sdk/src/index.ts'],
    ],
    ['a published manifest', ['packages/isomer-runtime/package.json']],
    [
      'a source file named like the benchmark harness',
      ['packages/isomer-sdk/src/bench/index.ts'],
    ],
  ])('counts %s', (_, files) => {
    expect(ships(files)).toBe(true);
  });

  it("counts a change to the Studio's in-package asset builder", () => {
    expect(
      shipsChange(
        ['packages/isomer-studio/build/build_app_assets.js'],
        publishedFolders(workspacePackages()),
        () => undefined
      )
    ).toBe(true);
  });

  it.each([
    ['docs', ['docs/index.md', 'README.md']],
    ['nothing', []],
    [
      'license reports and a private manifest',
      [
        'packages/isomer-primitives-slides/package.json',
        'packages/isomer-sdk/THIRD_PARTY_LICENSES.md',
      ],
    ],
    [
      "a published package's benchmark config and engine",
      [
        'packages/isomer-sdk/isomer-bench.config.cjs',
        'packages/isomer-sdk/bench/engine.cjs',
      ],
    ],
    [
      'a sibling folder sharing a prefix',
      ['packages/isomer-sdk-extra/index.ts'],
    ],
    [
      'a private package',
      ['packages/isomer-primitives-slides/src/registry.ts'],
    ],
  ])('ignores %s', (_, files) => {
    expect(ships(files)).toBe(false);
  });

  describe('package.json', () => {
    const manifest = (scripts, devDependencies = {}) =>
      JSON.stringify({ devDependencies, scripts });
    const change = (before, after) =>
      ships(['package.json'], { 'package.json': { after, before } });
    const build = { build: 'pnpm build:esm', 'build:esm': 'tsc --build' };

    it('counts a changed build script', () => {
      expect(
        change(
          manifest(build),
          manifest({ ...build, 'build:esm': 'tsc --build --force' })
        )
      ).toBe(true);
    });

    it('ignores other scripts and dependencies', () => {
      expect(
        change(
          manifest(build),
          manifest({ ...build, test: 'vitest' }, { zod: '^4' })
        )
      ).toBe(false);
    });
  });
});

describe('publishedFolders', () => {
  it('lists every non-private workspace package and no private one', () => {
    const folders = publishedFolders(workspacePackages());
    for (const { folder, manifest } of workspacePackages()) {
      expect(folders.includes(folder)).toBe(manifest.private !== true);
    }
  });

  it('keeps a package published at the last release that is now private or gone', () => {
    expect(
      publishedFolders(
        [pkg('isomer-sdk'), pkg('isomer-runtime', true)],
        [
          pkg('isomer-sdk'),
          pkg('isomer-runtime'),
          pkg('isomer-gone'),
          pkg('slides', true),
        ]
      )
    ).toEqual(['isomer-sdk', 'isomer-runtime', 'isomer-gone']);
  });
});

describe('build inputs', () => {
  it('covers every local script the build runs', () => {
    const { scripts } = JSON.parse(
      readFileSync(join(repoRoot, 'package.json'), 'utf-8')
    );
    const pending = Object.entries(scripts)
      .filter(([name]) => name.startsWith('build:'))
      .flatMap(([, command]) => command.match(/scripts\/\w+\.js/g) ?? []);
    const seen = new Set();
    while (pending.length > 0) {
      const script = pending.pop();
      if (seen.has(script)) {
        continue;
      }
      seen.add(script);
      const source = readFileSync(join(repoRoot, script), 'utf-8');
      for (const [, imported] of source.matchAll(/from '\.\/(\w+\.js)'/g)) {
        pending.push(`scripts/${imported}`);
      }
    }
    expect(
      [...seen].filter((script) => !BUILD_INPUTS.includes(script))
    ).toEqual([]);
  });
  it('covers every root file a package tsconfig extends', () => {
    const extended = workspacePackages(repoRoot).flatMap(({ dir }) =>
      readdirSync(dir)
        .filter((file) => /^tsconfig.*\.json$/.test(file))
        .flatMap((file) => {
          const config = readFileSync(join(dir, file), 'utf-8');
          const { extends: base } = JSON.parse(config);
          const path =
            typeof base === 'string' ? relative(repoRoot, join(dir, base)) : '';
          return path && !path.startsWith('packages/') ? [path] : [];
        })
    );
    expect(extended).not.toEqual([]);
    expect(extended.filter((file) => !BUILD_INPUTS.includes(file))).toEqual([]);
  });
});
