/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import type { SlackBlock } from '@elastic/isomer-sdk/slack';
import { css } from '@emotion/react';
import type { Block } from 'slack-blocks-to-jsx';
import { Message } from 'slack-blocks-to-jsx';

const LOGO = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="6" fill="#0B64DD"/><text x="18" y="24" font-family="Inter, Arial, sans-serif" font-size="16" font-weight="700" fill="#fff" text-anchor="middle">I</text></svg>'
)}`;

/** Both type the same Block Kit JSON, but disagree on which fields of some elements are optional. */
const toMessageBlocks = (blocks: readonly SlackBlock[]) =>
  [...blocks] as unknown as Block[];

/**
 * The message as Slack would draw it, via `slack-blocks-to-jsx`.
 *
 * Its stylesheet, `slack-blocks-to-jsx/dist/style.css`, is the host's to load.
 */
export const SlackSurface = ({ blocks }: { blocks: readonly SlackBlock[] }) => {
  const { colorMode, euiTheme } = useEuiTheme();
  return (
    <div
      css={css`
        padding: ${euiTheme.size.m};
        /* Matches slack-blocks-to-jsx's message canvas. */
        background: ${colorMode === 'DARK' ? 'rgb(26, 29, 33)' : '#fff'};
        #slack_blocks_to_jsx .text-base {
          font-size: 16px;
          line-height: 1.5;
        }
        /* Slack's header sizes, measured in Block Kit Builder; the library's are larger (themashcodee/slack-blocks-to-jsx#160). */
        #slack_blocks_to_jsx .slack_blocks_to_jsx__header [data-header-level] {
          font-size: 15px;
          font-weight: 900;
          line-height: 22.5px;
        }
        #slack_blocks_to_jsx
          .slack_blocks_to_jsx__header
          [data-header-level='1'] {
          font-size: 18px;
        }
        /* The library marks a header without a level as level 3, so it gets 3's weight, not Slack's 900. */
        #slack_blocks_to_jsx
          .slack_blocks_to_jsx__header
          [data-header-level='3'],
        #slack_blocks_to_jsx
          .slack_blocks_to_jsx__header
          [data-header-level='4'] {
          font-weight: 700;
        }
      `}>
      <Message
        blocks={toMessageBlocks(blocks)}
        name="Isomer"
        logo={LOGO}
        theme={colorMode === 'DARK' ? 'dark' : 'light'}
      />
    </div>
  );
};
