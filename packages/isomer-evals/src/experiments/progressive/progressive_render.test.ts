/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chartsPack } from '@elastic/isomer-primitives-charts';
import {
  metricExamples,
  tagCloudExamples,
} from '@elastic/isomer-primitives-charts/schema';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import {
  chartsGrids,
  chartsMulti,
  chartsOptions,
  chartsSingles,
  fenced,
  slideAnswers,
  slideReplays,
  slidesOptions,
} from './corpus';
import { type Replay, replayAnswer } from './replay';

const pct = (value: number | undefined) =>
  value === undefined ? '—' : `${Math.round(value * 100)}%`;

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length === 0
    ? Number.NaN
    : sorted.length % 2
      ? sorted[mid]!
      : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const firstDrawable = (replay: Replay) =>
  replay.nodes.find(({ validAlone }) => validAlone)?.fraction;

const firstNested = (replay: Replay) =>
  replay.nested.flatMap(({ children }) =>
    children.filter((c) => c !== undefined)
  )[0];

const topLevelTable = (replays: readonly Replay[]) =>
  [
    '| Composition | Bytes | Title | Top-level nodes drawable at | Closed | Whole doc |',
    '| --- | ---: | ---: | --- | ---: | --- |',
    ...replays.map(
      (r) =>
        `| ${r.id} | ${r.bytes} | ${pct(r.titleFraction)} | ${r.nodes
          .map((n) => `${n.type} ${n.validAlone ? pct(n.fraction) : '✗'}`)
          .join(', ')} | ${pct(r.closedFraction)} | ${
          r.wholeValid ? 'valid' : `✗ ${r.wholeErrors.join('; ')}`
        } |`
    ),
  ].join('\n');

const nestedTable = (replays: readonly Replay[]) =>
  [
    '| Composition | Container | Children drawable at | Container closed | First shell error |',
    '| --- | --- | --- | ---: | --- |',
    ...replays.flatMap((r) =>
      r.nested.map(
        (n) =>
          `| ${r.id} | ${n.type} | ${n.children.map(pct).join(', ') || '—'} | ${pct(
            n.closedFraction
          )} | ${n.shellErrors[0] ?? '—'} |`
      )
    ),
  ].join('\n');

const summary = (label: string, replays: readonly Replay[]) => {
  const first = replays.map(firstDrawable).filter((f) => f !== undefined);
  const nested = replays.map(firstNested).filter((f) => f !== undefined);
  const aloneValid = replays.flatMap((r) =>
    r.nodes.filter((n) => n.validAlone).map(() => r.wholeValid)
  );
  const drewThenFailed = replays.filter(
    (r) =>
      !r.wholeValid &&
      (r.nodes.some((n) => n.validAlone) || firstNested(r) !== undefined)
  ).length;
  return `| ${label} | ${replays.length} | ${pct(median(first))} | ${pct(
    Math.max(...first)
  )} | ${nested.length === 0 ? '—' : pct(median(nested))} | ${
    aloneValid.filter((valid) => !valid).length
  } of ${aloneValid.length} | ${drewThenFailed} |`;
};

const metric = metricExamples[0]!.node as PrimitiveNode;
const tagCloud = tagCloudExamples[0]!.node as PrimitiveNode;
const frame = slideAnswers
  .map(
    ([, answer]) =>
      JSON.parse(
        answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)
      ) as Composition
  )
  .find(({ body }) => body.length === 1)!.body[0]!;
const countValues = (value: unknown): number =>
  1 +
  (value !== null && typeof value === 'object'
    ? Object.values(value).reduce<number>((sum, v) => sum + countValues(v), 0)
    : 0);
// Room for any one of the budget case's nodes wrapped alone, but not all three.
const budget = Math.max(
  ...[metric, tagCloud].map((node) =>
    countValues({ type: 'view', body: [node] })
  )
);
const budgeted = createIsomerRuntime({
  packs: [chartsPack],
  inputBudget: { values: budget },
});

// One composition per rule that only the whole document can check; every
// node in each validates alone.
const wholeOnly = [
  replayAnswer(
    'duplicate node ids',
    fenced({
      type: 'view',
      title: 'Duplicate ids',
      body: [
        { ...metric, id: 'requests' },
        { ...tagCloud, id: 'requests' },
      ],
    }),
    chartsOptions
  ),
  replayAnswer(
    '`packVersions` naming a newer pack, written last',
    fenced({
      type: 'view',
      title: 'Pack versions',
      body: [metric, tagCloud],
      packVersions: { charts: 2 },
    }),
    chartsOptions
  ),
  replayAnswer(
    `input budget of ${budget} values, each node under it`,
    fenced({ type: 'view', title: 'Budget', body: [metric, metric, tagCloud] }),
    { ...chartsOptions, runtime: budgeted }
  ),
  replayAnswer(
    'slides frame rule: two `slideFrame` nodes',
    fenced({ type: 'view', title: 'Two slides', body: [frame, frame] }),
    slidesOptions
  ),
];

describe('progressive rendering experiment (#680)', () => {
  it('never reports an unclosed node and finishes every replay', () => {
    for (const replay of [
      ...slideReplays,
      ...chartsMulti,
      ...chartsGrids,
      ...chartsSingles,
    ]) {
      expect(replay.readerError, replay.id).toBeUndefined();
      expect(replay.closedFraction, replay.id).toBeLessThanOrEqual(1);
      expect(replay.nodes.length, replay.id).toBeGreaterThan(0);
    }
  });

  it('writes the results', async () => {
    const report = [
      '# Progressive rendering replay (#680)',
      '',
      "Generated by `progressive_render.test.ts`. Each answer is replayed as a growing prefix in 64-byte steps; fractions are bytes received over the answer's total bytes, fence included, rounded up to the step that first saw the event.",
      '',
      '## Summary',
      '',
      '| Set | Compositions | Median first top-level node | Worst first top-level node | Median first nested child | Alone-valid nodes in an invalid doc | Docs that drew something, then ended invalid |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
      summary('slides corpus answers', slideReplays),
      summary('charts multi-node (synthetic)', chartsMulti),
      summary('charts grid examples', chartsGrids),
      summary('charts single-node examples', chartsSingles),
      '',
      '## Slides corpus, top level',
      '',
      topLevelTable(slideReplays),
      '',
      '## Slides corpus, one level down (`slideFrame.body`)',
      '',
      nestedTable(slideReplays),
      '',
      '## Charts multi-node compositions (synthetic), top level',
      '',
      topLevelTable(chartsMulti),
      '',
      '## Charts grid examples, one level down (`grid.panels`)',
      '',
      topLevelTable(chartsGrids),
      '',
      nestedTable(chartsGrids),
      '',
      '## Rules only the whole document can check (constructed)',
      '',
      topLevelTable(wholeOnly),
      '',
      '## Charts single-node examples',
      '',
      topLevelTable(chartsSingles),
      '',
    ].join('\n');
    await expect(report).toMatchFileSnapshot('./results.md');
  });
});
