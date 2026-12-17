/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  analyzeCommits,
  BUILD_INPUTS,
  distTagOf,
  publish,
  publishedFolders,
  shipsChange,
  shipsSince,
  verifyConditions,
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

describe('the dry-run guard', () => {
  const SHA = 'a'.repeat(40);
  const OTHER = 'b'.repeat(40);
  const summaryFile = () =>
    join(mkdtempSync(join(tmpdir(), 'release-summary-')), 'summary.md');
  const live = (env) => ({ cwd: repoRoot, env, options: { dryRun: false } });
  const checkout = (sha) => vi.mocked(execFileSync).mockReturnValue(`${sha}\n`);

  describe('verifyConditions', () => {
    it.each([
      [{}],
      [{ RELEASE_SHA: SHA }],
      [{ RELEASE_VERSION: '0.6.2' }],
      [{ RELEASE_SHA: ' ', RELEASE_VERSION: '0.6.2' }],
    ])('stops a live release missing the dry run it ships: %j', (env) => {
      checkout(SHA);
      expect(() => verifyConditions({}, live(env))).toThrow(
        /needs the sha and version.*Run a fresh dry run/
      );
    });

    it('stops a live release of a commit other than the dry run', () => {
      checkout(OTHER);
      expect(() =>
        verifyConditions(
          {},
          live({ RELEASE_SHA: SHA, RELEASE_VERSION: '0.6.2' })
        )
      ).toThrow(`The dry run was of ${SHA}, but this run checked out ${OTHER}`);
    });

    it('lets a live release of the dry run’s commit go on', () => {
      checkout(SHA);
      expect(() =>
        verifyConditions(
          {},
          live({ RELEASE_SHA: SHA, RELEASE_VERSION: '0.6.2' })
        )
      ).not.toThrow();
    });

    it('holds a dry run given the inputs to the same checks, so release.yml can check before a live run writes', () => {
      checkout(OTHER);
      expect(() =>
        verifyConditions(
          {},
          {
            cwd: repoRoot,
            env: { RELEASE_SHA: SHA, RELEASE_VERSION: '0.6.2' },
            options: { dryRun: true },
          }
        )
      ).toThrow(`The dry run was of ${SHA}, but this run checked out ${OTHER}`);
      expect(() =>
        verifyConditions(
          {},
          { env: { RELEASE_SHA: SHA }, options: { dryRun: true } }
        )
      ).toThrow(/needs the sha and version/);
    });

    it('asks a dry run for nothing', () => {
      expect(() =>
        verifyConditions({}, { env: {}, options: { dryRun: true } })
      ).not.toThrow();
      expect(execFileSync).not.toHaveBeenCalled();
    });
  });

  describe('verifyRelease', () => {
    const release = (version, gitHead, env, dryRun = false) =>
      verifyRelease(
        {},
        {
          branch: { name: '0.6' },
          env,
          nextRelease: { version, gitHead },
          options: { dryRun },
        }
      );

    it('lets a live release that calculates the reviewed version go on', () => {
      expect(() =>
        release('0.6.2', SHA, { RELEASE_SHA: SHA, RELEASE_VERSION: '0.6.2' })
      ).not.toThrow();
    });

    it.each([
      ['0.6.3', SHA],
      ['0.6.2', OTHER],
    ])('stops a live release that calculates %s at %s', (version, gitHead) => {
      expect(() =>
        release(version, gitHead, {
          RELEASE_SHA: SHA,
          RELEASE_VERSION: '0.6.2',
        })
      ).toThrow(/The dry run proposed 0\.6\.2.*Run a fresh dry run/);
    });

    it('stops a dry run given the inputs that calculates another version, and writes no summary', () => {
      const path = summaryFile();
      expect(() =>
        release(
          '0.6.3',
          SHA,
          {
            GITHUB_STEP_SUMMARY: path,
            RELEASE_SHA: SHA,
            RELEASE_VERSION: '0.6.2',
          },
          true
        )
      ).toThrow(/The dry run proposed 0\.6\.2/);
      expect(existsSync(path)).toBe(false);
    });

    it('writes the branch, commit, version and publish command to a dry run’s summary', () => {
      const path = summaryFile();
      release('0.6.2', SHA, { GITHUB_STEP_SUMMARY: path }, true);
      const summary = readFileSync(path, 'utf8');
      expect(summary).toContain('### Proposed release: 0.6.2');
      expect(summary).toContain(`- Branch: \`0.6\``);
      expect(summary).toContain(`- Commit: \`${SHA}\``);
      expect(summary).toContain(
        `gh workflow run release.yml --ref 0.6 -f dry_run=false -f sha=${SHA} -f version=0.6.2`
      );
    });
  });

  it('stops a run given the inputs that finds nothing to release', async () => {
    vi.mocked(execFileSync).mockReturnValue('');
    await expect(
      analyzeCommits(
        { preset: 'angular' },
        {
          cwd: repoRoot,
          branch: { name: '0.6' },
          env: { RELEASE_SHA: SHA, RELEASE_VERSION: '0.6.3' },
          options: { dryRun: true },
          commits: [],
          lastRelease: { gitTag: 'v0.6.2' },
          logger: { log: () => {} },
        }
      )
    ).rejects.toThrow(/proposed 0\.6\.3, but this run finds nothing/);
  });

  it('says in the summary when nothing releases', async () => {
    const path = summaryFile();
    vi.mocked(execFileSync).mockReturnValue('');
    await analyzeCommits(
      { preset: 'angular' },
      {
        cwd: repoRoot,
        branch: { name: '0.6' },
        env: { GITHUB_STEP_SUMMARY: path },
        options: { dryRun: true },
        commits: [],
        lastRelease: { gitTag: 'v0.6.2' },
        logger: { log: () => {} },
      }
    );
    expect(readFileSync(path, 'utf8')).toContain(
      '### Nothing to release\n\nNo commit on `0.6` since v0.6.2'
    );
  });
});

describe('verifyRelease', () => {
  const verify = (name, version) => () =>
    verifyRelease(
      {},
      { branch: { name }, nextRelease: { version }, options: { dryRun: true } }
    );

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
