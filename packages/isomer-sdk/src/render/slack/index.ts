/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { type SlackAssetCollector, type SlackAssetRequest } from './assets';
export { slackBlockKitBuilderUrl } from './block_kit_builder';
export {
  type SlackBlock,
  type SlackContainerChildBlock,
  type SlackDataTableCell,
  type SlackDataVisualizationChart,
  type SlackDataVisualizationDatum,
  type SlackDataVisualizationSeries,
  type SlackHeaderLevel,
  type SlackLayoutChildBlock,
  type SlackLayoutItem,
  type SlackRawNumberElement,
  type SlackRawTextElement,
  type SlackRichTextBlockElement,
  type SlackRichTextInline,
  type SlackRichTextLink,
  type SlackRichTextList,
  type SlackRichTextPreformatted,
  type SlackRichTextQuote,
  type SlackRichTextSection,
  type SlackRichTextStyle,
  type SlackRichTextTag,
  type SlackRichTextText,
  type SlackTableCell,
  type SlackTagColor,
  SLACK_LIMITS,
} from './blocks';
export { type SlackContainerOptions, slackContainer } from './container';
export {
  type SlackEnvelopeDispatcher,
  type SlackEnvelopeOptions,
  type SlackEnvelopeResult,
  renderSlackEnvelope,
} from './envelope';
export {
  type SlackNativeFallback,
  type SlackNodeOptions,
  slackWithFallback,
} from './fallback';

export {
  type SlackLinkOptions,
  bold,
  clampEscapedMrkdwn,
  clampMrkdwn,
  clampSlackText,
  code,
  codeBlock,
  escapeMrkdwn,
  isAbsoluteHttpUrl,
  italic,
  link,
  slackLinkUrl,
} from './format';

export {
  type SlackLayoutCell,
  type SlackLayoutOptions,
  slackLayout,
} from './layout';

export { slackLimitProblems, unmodeledSlackBlockTypes } from './limit_problems';

export {
  markdownContentToEnvelopeBlocks,
  markdownContentToSlackBlocks,
} from './markdown_content';

export { type SlackBlockOf, type SlackElementOf } from './narrow';
export {
  type UnmodeledSlackBlock,
  isModeledSlackBlockType,
  isUnmodeledSlackBlock,
  unmodeledSlackBlock,
} from './unmodeled';
