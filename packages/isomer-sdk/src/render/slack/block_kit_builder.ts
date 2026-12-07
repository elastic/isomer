/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackBlock } from './blocks';

/** A link that opens `blocks` as a message in Slack's Block Kit Builder, for debugging; the blocks ride in the URL's fragment, so they never reach a server. */
export const slackBlockKitBuilderUrl = (
  blocks: readonly SlackBlock[]
): string =>
  `https://app.slack.com/block-kit-builder#${encodeURIComponent(JSON.stringify({ blocks }))}`;
