/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackBlock } from '@elastic/isomer-sdk/slack';
import { slackLimitProblems } from '@elastic/isomer-sdk/slack';

/** Env vars that name the dev server's Slack destination; when both are set, they win over one sent from the page. */
export const SLACK_TOKEN_ENV = 'ISOMER_STUDIO_SLACK_TOKEN';
export const SLACK_CHANNEL_ENV = 'ISOMER_STUDIO_SLACK_CHANNEL';

/** The status that asks the page for a token and channel, because the environment names none. */
export const NEEDS_DESTINATION = 428;

export interface SlackPostResponse {
  status: number;
  text: string;
}

interface Destination {
  token: string;
  channel: string;
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

const destinationOf = (value: unknown): Destination | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { token, channel } = value as Record<string, unknown>;
  return isNonEmptyString(token) && isNonEmptyString(channel)
    ? { token: token.trim(), channel: channel.trim() }
    : undefined;
};

/** Posts a `{ text, blocks, destination? }` body to Slack's `chat.postMessage`, after `slackLimitProblems` passes it. */
export const postSlackMessage = async (
  body: unknown,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch
): Promise<SlackPostResponse> => {
  if (typeof body !== 'object' || body === null) {
    return { status: 400, text: 'Not a Slack message.' };
  }
  const { text, blocks, destination } = body as Record<string, unknown>;
  if (typeof text !== 'string' || !Array.isArray(blocks)) {
    return { status: 400, text: 'Not a Slack message.' };
  }
  const target =
    destinationOf({
      token: env[SLACK_TOKEN_ENV],
      channel: env[SLACK_CHANNEL_ENV],
    }) ?? destinationOf(destination);
  if (!target) {
    return {
      status: NEEDS_DESTINATION,
      text: `Set ${SLACK_TOKEN_ENV} and ${SLACK_CHANNEL_ENV}, or enter a token and channel.`,
    };
  }
  const { token, channel } = target;
  const problems = slackLimitProblems({ text, blocks: blocks as SlackBlock[] });
  if (problems.length) {
    return {
      status: 400,
      text: `Slack would refuse this message:\n${problems.join('\n')}`,
    };
  }

  const response = await fetchImpl('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({ channel, text, blocks }),
  });
  // Slack answers 200 with `ok: false` for most failures.
  const result = (await response.json().catch(() => undefined)) as
    | {
        ok?: boolean;
        error?: string;
        response_metadata?: { messages?: string[] };
      }
    | undefined;
  if (!result?.ok) {
    const details = result?.response_metadata?.messages ?? [];
    return {
      status: 502,
      text: [
        `Slack refused the message: ${result?.error ?? `HTTP ${response.status}`}`,
        ...details,
      ].join('\n'),
    };
  }
  return { status: 200, text: `Posted to ${channel}.` };
};
