/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PostSlack } from '../types';

import { SlackPost } from './slack_post';

const message = { text: 'Hi', blocks: [] };

afterEach(() => window.localStorage.clear());

describe('SlackPost', () => {
  it('asks for a token and channel when the server has none, then saves them and posts with them', async () => {
    const postSlack = vi.fn<PostSlack>((_message, destination) =>
      Promise.resolve(destination ? 'posted' : 'needs-destination')
    );
    render(<SlackPost {...{ postSlack, ...message }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Post to Slack' }));
    fireEvent.change(await screen.findByPlaceholderText('xoxb-…'), {
      target: { value: ' xoxb-1 ' },
    });
    fireEvent.change(screen.getByPlaceholderText('C0123456789'), {
      target: { value: 'C1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and post' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Posted.');
    expect(postSlack).toHaveBeenLastCalledWith(message, {
      token: 'xoxb-1',
      channel: 'C1',
    });
    expect(screen.queryByPlaceholderText('xoxb-…')).not.toBeInTheDocument();
    expect(
      JSON.parse(
        window.localStorage.getItem('isomer-studio:slack-destination')!
      )
    ).toEqual({ token: 'xoxb-1', channel: 'C1' });
  });

  it('posts with a saved destination until it is forgotten', async () => {
    window.localStorage.setItem(
      'isomer-studio:slack-destination',
      JSON.stringify({ token: 'xoxb-1', channel: 'C1' })
    );
    const postSlack = vi.fn<PostSlack>(() => Promise.resolve('posted'));
    render(<SlackPost {...{ postSlack, ...message }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Post to Slack' }));
    await screen.findByRole('status');
    expect(postSlack).toHaveBeenLastCalledWith(message, {
      token: 'xoxb-1',
      channel: 'C1',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Forget saved token' }));
    expect(
      window.localStorage.getItem('isomer-studio:slack-destination')
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Post to Slack' }));
    await vi.waitFor(() =>
      expect(postSlack).toHaveBeenLastCalledWith(message, undefined)
    );
  });

  it('keeps every mounted control on the destination saved or forgotten in another', async () => {
    const postSlack = vi.fn<PostSlack>((_message, destination) =>
      Promise.resolve(destination ? 'posted' : 'needs-destination')
    );
    render(
      <>
        <SlackPost {...{ postSlack, ...message }} />
        <SlackPost {...{ postSlack, ...message }} />
      </>
    );
    const [first, second] = screen.getAllByRole('button', {
      name: 'Post to Slack',
    });

    fireEvent.click(first!);
    fireEvent.change(await screen.findByPlaceholderText('xoxb-…'), {
      target: { value: 'xoxb-1' },
    });
    fireEvent.change(screen.getByPlaceholderText('C0123456789'), {
      target: { value: 'C1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and post' }));
    await screen.findByRole('status');

    fireEvent.click(second!);
    await vi.waitFor(() =>
      expect(postSlack).toHaveBeenLastCalledWith(message, {
        token: 'xoxb-1',
        channel: 'C1',
      })
    );

    expect(
      screen.getAllByRole('button', { name: 'Forget saved token' })
    ).toHaveLength(2);
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Forget saved token' })[0]!
    );
    expect(
      screen.queryByRole('button', { name: 'Forget saved token' })
    ).not.toBeInTheDocument();
    fireEvent.click(second!);
    await vi.waitFor(() =>
      expect(postSlack).toHaveBeenLastCalledWith(message, undefined)
    );
  });

  it('disables posting again while a post is pending', async () => {
    let finish: (result: 'posted') => void = () => {};
    const postSlack = vi.fn<PostSlack>((_message, destination) =>
      destination
        ? new Promise((resolve) => (finish = resolve))
        : Promise.resolve('needs-destination')
    );
    render(<SlackPost {...{ postSlack, ...message }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Post to Slack' }));
    fireEvent.change(await screen.findByPlaceholderText('xoxb-…'), {
      target: { value: 'xoxb-1' },
    });
    fireEvent.change(screen.getByPlaceholderText('C0123456789'), {
      target: { value: 'C1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and post' }));
    fireEvent.click(screen.getByRole('button', { name: /Save and post/ }));
    fireEvent.click(screen.getByRole('button', { name: /Post to Slack/ }));

    expect(postSlack).toHaveBeenCalledTimes(2);
    finish('posted');
    await screen.findByRole('status');
  });

  it('shows why a post failed', async () => {
    const postSlack = vi.fn<PostSlack>(() =>
      Promise.reject(new Error('Slack refused the message: invalid_blocks'))
    );
    render(<SlackPost {...{ postSlack, ...message }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Post to Slack' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Slack refused the message: invalid_blocks'
    );
  });
});
