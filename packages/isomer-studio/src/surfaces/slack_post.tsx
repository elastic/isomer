/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFieldPassword,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiText,
} from '@elastic/eui';
import type { SlackBlock } from '@elastic/isomer-sdk/slack';

import { errorMessage } from '../model/error_message';
import type { PostSlack, SlackDestination } from '../types';

const STORAGE_KEY = 'isomer-studio:slack-destination';

// `storage` fires only in other documents, so this page's own changes need their own event.
const CHANGE_EVENT = 'isomer-studio:slack-destination-change';

const readSaved = (): string | null => {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

const subscribe = (onChange: () => void) => {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
};

const destinationOf = (saved: string | null): SlackDestination | undefined => {
  try {
    const { token, channel } = (JSON.parse(saved ?? 'null') ??
      {}) as Partial<SlackDestination>;
    return typeof token === 'string' && typeof channel === 'string'
      ? { token, channel }
      : undefined;
  } catch {
    return undefined;
  }
};

const saveDestination = (destination: SlackDestination | undefined) => {
  try {
    if (destination) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(destination));
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Storage may be unavailable; the destination then lasts for one post.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

type Status =
  | { kind: 'idle' }
  | { kind: 'posting' }
  | { kind: 'posted' }
  | { kind: 'failed'; message: string };

/** Posts the message to the dev server's Slack channel, or to a token and channel saved in this browser. */
export const SlackPost = ({
  postSlack,
  text,
  blocks,
}: {
  postSlack: PostSlack;
  text: string;
  blocks: readonly SlackBlock[];
}) => {
  const saved = useSyncExternalStore(subscribe, readSaved);
  const destination = useMemo(() => destinationOf(saved), [saved]);
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<SlackDestination>(
    () => destination ?? { token: '', channel: '' }
  );
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const post = async (to: SlackDestination | undefined) => {
    setStatus({ kind: 'posting' });
    try {
      const result = await postSlack({ text, blocks }, to);
      setAsking(result === 'needs-destination');
      setStatus(result === 'posted' ? { kind: 'posted' } : { kind: 'idle' });
    } catch (error) {
      setStatus({
        kind: 'failed',
        message: errorMessage(error),
      });
    }
  };

  const saveAndPost = () => {
    const next = { token: draft.token.trim(), channel: draft.channel.trim() };
    saveDestination(next);
    void post(next);
  };

  const forget = () => {
    saveDestination(undefined);
    setDraft({ token: '', channel: '' });
  };

  return (
    <>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            iconType="push"
            isLoading={status.kind === 'posting'}
            onClick={() => void post(destination)}>
            Post to Slack
          </EuiButtonEmpty>
        </EuiFlexItem>
        {destination ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="s" color="text" onClick={forget}>
              Forget saved token
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {asking ? (
        <EuiFlexGroup gutterSize="s" alignItems="flexEnd" wrap>
          <EuiFlexItem grow={false}>
            <EuiFormRow
              label="Bot token"
              helpText="Saved in this browser's local storage.">
              <EuiFieldPassword
                type="dual"
                placeholder="xoxb-…"
                compressed
                value={draft.token}
                onChange={({ target: { value } }) =>
                  setDraft({ ...draft, token: value })
                }
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow label="Channel ID" helpText=" ">
              <EuiFieldText
                compressed
                placeholder="C0123456789"
                value={draft.channel}
                onChange={({ target: { value } }) =>
                  setDraft({ ...draft, channel: value })
                }
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow hasEmptyLabelSpace helpText=" ">
              <EuiButton
                size="s"
                isLoading={status.kind === 'posting'}
                isDisabled={!draft.token.trim() || !draft.channel.trim()}
                onClick={saveAndPost}>
                Save and post
              </EuiButton>
            </EuiFormRow>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
      {status.kind === 'posted' ? (
        <EuiText size="s" color="success" role="status">
          Posted.
        </EuiText>
      ) : null}
      {status.kind === 'failed' ? (
        <EuiText size="s" color="danger" role="alert">
          <pre>{status.message}</pre>
        </EuiText>
      ) : null}
    </>
  );
};
