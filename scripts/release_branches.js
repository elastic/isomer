/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Prints the branch semantic-release should run as its only release branch, or nothing to use `.releaserc.json`; see RELEASING.md. */

import { pathToFileURL } from 'node:url';

import {
  highestReleaseTag,
  MAINTENANCE_BRANCH,
  RELEASE_TAG,
} from './semantic_release_workspace.js';

/** `ref` while it is a maintenance branch that no release has passed, otherwise `undefined`. */
export const releaseBranchOverride = (ref, highestTag) => {
  const branch = MAINTENANCE_BRANCH.exec(ref);
  if (branch === null) {
    return undefined;
  }
  const [major, minor] = branch.slice(1).map(Number);
  const [tagMajor = 0, tagMinor = 0] = (
    RELEASE_TAG.exec(highestTag ?? '') ?? []
  )
    .slice(1)
    .map(Number);
  return tagMajor < major || (tagMajor === major && tagMinor <= minor)
    ? ref
    : undefined;
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(
    releaseBranchOverride(process.argv[2], highestReleaseTag()) ?? ''
  );
}
