/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';

const MAX = SLACK_LIMITS.dataVisualizationLabelChars;

const graphemes = (text: string): string[] =>
  Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    ({ segment }) => segment
  );

/**
 * `label` as it is when it fits Slack's label limit, else its start and end
 * either side of an ellipsis, cut at grapheme boundaries, the end kept the
 * longer since it most often tells names apart: `checkout-…-eu-west-1`.
 */
export const shortLabel = (label: string): string => {
  if (label.length <= MAX) {
    return label;
  }
  const parts = graphemes(label);
  const budget = MAX - 1;
  let head = '';
  for (const part of parts) {
    if (head.length + part.length > Math.floor(budget / 2)) {
      break;
    }
    head += part;
  }
  let tail = '';
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]!;
    if (head.length + tail.length + part.length > budget) {
      break;
    }
    tail = part + tail;
  }
  return `${head.trimEnd()}…${tail.trimStart()}`;
};

/** Each of `labels` as {@link shortLabel} has it; none when two different labels would read alike. */
export const shortLabels = (
  labels: readonly string[]
): string[] | undefined => {
  const short = labels.map(shortLabel);
  return new Set(short).size === new Set(labels).size ? short : undefined;
};

/**
 * The sentence naming each label the chart shortens in full, none when it
 * shortens none, and `false` when the sentence would pass a context element's
 * limit.
 */
export const shortenedNote = (
  labels: readonly string[]
): string | false | undefined => {
  const shortened = [...new Set(labels)].flatMap((label) => {
    const short = shortLabel(label);
    return short === label ? [] : [`${label} to ${short}`];
  });
  if (shortened.length === 0) {
    return undefined;
  }
  const list =
    shortened.length === 1
      ? shortened[0]!
      : `${shortened.slice(0, -1).join(', ')} and ${shortened.at(-1)}`;
  const note = `The chart shortens ${list}.`;
  return note.length <= SLACK_LIMITS.contextElementChars ? note : false;
};
