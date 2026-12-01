/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

interface Manifest {
  exports?: Record<string, string>;
}

const { scenarios, unlistedEntries } = createRequire(import.meta.url)(
  '../cli/suites/size.cjs'
) as {
  scenarios: (configs: never[]) => Promise<unknown[]>;
  unlistedEntries: (
    listed: string[],
    manifestOf: (name: string) => Manifest
  ) => string[];
};

describe('the size suite', () => {
  it('finds an export the list leaves out, but not a testing one', () => {
    const manifests: Record<string, Manifest> = {
      '@elastic/a': { exports: { '.': '', './b': '', './testing': '' } },
      '@elastic/c': {},
    };
    expect(
      unlistedEntries(
        ['@elastic/a', '@elastic/c'],
        (name) => manifests[name] ?? {}
      )
    ).toEqual(['@elastic/a/b']);
  });

  it("measures every shipped export of this repository's packages", async () => {
    await expect(scenarios([])).resolves.not.toHaveLength(0);
  });
});
