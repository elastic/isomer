/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScaleToken } from '@elastic/distillate';

import type { SlideLayout } from '../../render/context';
import { stripMarks } from '../../render/marks';
import { tone as toneTheme } from '../../theme/components/shared';
import { split } from '../../theme/components/split';
import { scalePx } from '../../theme/scale';
import type { SlideSplitDivider, SlideSplitRatio } from '../../theme/variants';
import { lineBox, measureText } from '../size';

import type { SlideSplitLayoutNode, SplitPane } from './types';

const middle: Record<SlideSplitDivider, number> = {
  gap: 0,
  rule: scalePx(split.ruleWidth),
  hairline: scalePx(split.hairlineWidth),
  arrow: scalePx(split.arrowWidth),
};

const fr = ({ value }: ScaleToken): number | undefined =>
  value.endsWith('fr') ? parseFloat(value) : undefined;

/** The two panes' widths in pixels when the split spans `total`, never negative; a fixed track takes no more than the split has. */
export const paneWidths = (
  total: number,
  ratio: SlideSplitRatio,
  divider: SlideSplitDivider
): [number, number] => {
  const { left, right } = split.ratio[ratio];
  const free = Math.max(
    0,
    total - 2 * scalePx(split.dividerGap[divider]) - middle[divider]
  );
  const fixedWidth = (track: ScaleToken) => Math.min(free, scalePx(track));
  const fixed = [left, right].reduce(
    (sum, track) => sum + (fr(track) === undefined ? fixedWidth(track) : 0),
    0
  );
  const shares = (fr(left) ?? 0) + (fr(right) ?? 0);
  const width = (track: ScaleToken) => {
    const share = fr(track);
    return share === undefined
      ? fixedWidth(track)
      : Math.max(0, ((free - fixed) * share) / shares);
  };
  return [width(left), width(right)];
};

const cueWidth = scalePx(toneTheme.cue.size) + scalePx(toneTheme.cue.gap);

/** A split's panes, left then right. Validation holds `panes` to exactly two. */
export const splitPanes = ({
  panes,
}: SlideSplitLayoutNode): readonly [SplitPane, SplitPane] => [
  panes[0]!,
  panes[1]!,
];

const labelHeight = ({ label, tone }: SplitPane, width: number): number =>
  label
    ? measureText(label, split.label, width - (tone ? cueWidth : 0)).lines *
        lineBox(split.label) +
      scalePx(split.labelGap)
    : 0;

/** The layout each pane's items get inside `layout`: the pane's width, and the height its label, wrapped at that width, and the split's footnote leave. */
export const paneLayouts = (
  { width, height }: SlideLayout,
  node: SlideSplitLayoutNode
): [SlideLayout, SlideLayout] => {
  const { ratio = 'even', divider = 'gap', footnote } = node;
  const [left, right] = splitPanes(node);
  const footnoteHeight = footnote
    ? scalePx(split.footnoteGap) +
      measureText(
        stripMarks(footnote),
        split.footnote,
        Math.min(width, scalePx(split.footnoteMaxWidth))
      ).lines *
        lineBox(split.footnote)
    : 0;
  const widths = paneWidths(width, ratio, divider);
  const pane = (fields: SplitPane, index: 0 | 1): SlideLayout => ({
    width: widths[index],
    height: Math.max(
      0,
      height - footnoteHeight - labelHeight(fields, widths[index])
    ),
  });
  return [pane(left, 0), pane(right, 1)];
};
