/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';

import { NEEDS_DESTINATION } from '../model/slack_destination';

import {
  postSlackMessage,
  SLACK_CHANNEL_ENV,
  SLACK_TOKEN_ENV,
} from './slack_post';

const message = {
  text: 'Hi',
  blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Hi' } }],
};
const env = { [SLACK_TOKEN_ENV]: 'xoxb-env', [SLACK_CHANNEL_ENV]: 'C-env' };

const slackAnswering = (body: unknown) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body)));

describe('postSlackMessage', () => {
  it('posts to the environment’s channel with its token, over one sent from the page', async () => {
    const fetchImpl = slackAnswering({ ok: true });
    const result = await postSlackMessage(
      { ...message, destination: { token: 'xoxb-page', channel: 'C-page' } },
      env,
      fetchImpl
    );

    expect(result).toEqual({ status: 200, text: 'Posted to C-env.' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://slack.com/api/chat.postMessage');
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer xoxb-env'
    );
    expect(JSON.parse(init?.body as string)).toEqual({
      channel: 'C-env',
      ...message,
    });
  });

  it('posts to the page’s destination when the environment names none', async () => {
    const fetchImpl = slackAnswering({ ok: true });
    const result = await postSlackMessage(
      { ...message, destination: { token: 'xoxb-page', channel: 'C-page' } },
      { [SLACK_TOKEN_ENV]: 'xoxb-env' },
      fetchImpl
    );

    expect(result.status).toBe(200);
    expect(
      new Headers(fetchImpl.mock.calls[0]![1]?.headers).get('authorization')
    ).toBe('Bearer xoxb-page');
  });

  it('asks for a destination when neither names one, without calling Slack', async () => {
    const fetchImpl = slackAnswering({ ok: true });
    const result = await postSlackMessage(
      { ...message, destination: { token: ' ', channel: 'C' } },
      {},
      fetchImpl
    );

    expect(result.status).toBe(NEEDS_DESTINATION);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses a message past Slack’s limits without calling Slack', async () => {
    const fetchImpl = slackAnswering({ ok: true });
    const result = await postSlackMessage(
      {
        text: 'Hi',
        blocks: Array.from({ length: 51 }, () => message.blocks[0]),
      },
      env,
      fetchImpl
    );

    expect(result.status).toBe(400);
    expect(result.text).toMatch(/^Slack would refuse this message:\n/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports Slack’s `ok: false` with its error and messages', async () => {
    const result = await postSlackMessage(
      message,
      env,
      slackAnswering({
        ok: false,
        error: 'invalid_blocks',
        response_metadata: { messages: ['[ERROR] bad chart'] },
      })
    );

    expect(result).toEqual({
      status: 502,
      text: 'Slack refused the message: invalid_blocks\n[ERROR] bad chart',
    });
  });

  it.each([null, 'text', { text: 'Hi' }, { blocks: [] }])(
    'rejects %j as not a message',
    async (body) => {
      expect(
        (await postSlackMessage(body, env, slackAnswering({}))).status
      ).toBe(400);
    }
  );
});
