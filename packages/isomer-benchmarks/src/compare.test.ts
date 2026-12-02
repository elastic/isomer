/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import {
  fromMarkdown,
  gfm,
  gfmFromMarkdown,
} from '../../isomer-sdk/lib/cjs/render/markdown/parsers';

import {
  compareSummaries,
  comparisonToMarkdown,
  parityProblems,
  parsePair,
} from './compare';

const spread = (median: number) => ({ median, min: median, max: median });
const measures = [
  { key: 'peakRssMb', label: 'Peak RSS (MB)', digits: 0 },
  { key: 'heapMb', label: 'Heap (MB)', digits: 1 },
];
const scenarios = [{ name: 'one', about: '' }];

describe('compareSummaries', () => {
  it('gives the change from a to b in units and as a percentage of a', () => {
    const comparison = compareSummaries(
      { one: { peakRssMb: spread(200), heapMb: spread(17.1) } },
      { one: { peakRssMb: spread(150), heapMb: spread(8.6) } },
      scenarios,
      measures
    );
    expect(comparison.one?.peakRssMb).toEqual({
      a: 200,
      b: 150,
      delta: -50,
      percent: -25,
    });
    expect(comparison.one?.heapMb?.delta).toBeCloseTo(-8.5);
  });

  it('leaves out a measure either side lacks, and a percentage of 0', () => {
    const comparison = compareSummaries(
      { one: { peakRssMb: spread(0), heapMb: spread(1) } },
      { one: { peakRssMb: spread(5) } },
      scenarios,
      measures
    );
    expect(comparison.one).toEqual({
      peakRssMb: { a: 0, b: 5, delta: 5, percent: null },
    });
  });
});

describe('comparisonToMarkdown', () => {
  it.each(['scenario|\\`\nnext', '', ' one ', '   '])(
    'round-trips all escaped characters with scenario %j',
    (name) => {
      const label =
        ' ~~peak~~ pipe| backslash\\ tick` &amp; <b> *_[] " {}\r\n\u2028\u2029next ';
      const table = comparisonToMarkdown({
        measures: [{ key: 'x', label, digits: 0 }],
        scenarios: [{ name, about: '' }],
        comparison: { [name]: { x: { a: 1, b: 2, delta: 1, percent: 100 } } },
        labels: { a: label, b: label },
      });
      const parsed = fromMarkdown(table, {
        extensions: [gfm()],
        mdastExtensions: [gfmFromMarkdown()],
      });
      const [node] = parsed.children;
      expect(node?.type).toBe('table');
      if (node?.type !== 'table') {
        throw new Error('expected table');
      }
      const text = (each: {
        type: string;
        value?: string;
        children?: readonly { type: string }[];
      }): string =>
        each.type === 'html'
          ? ''
          : (each.value ?? each.children?.map(text).join('') ?? '');
      expect(node.children).toHaveLength(2);
      expect(node.children.every((row) => row.children.length === 6)).toBe(
        true
      );
      expect(text(node.children[0]!.children[2]!)).toBe(label);
      expect(text(node.children[1]!.children[0]!)).toBe(name);
      expect(text(node.children[1]!.children[1]!)).toBe(label);
    }
  );

  it('handles long interior whitespace without a trailing whitespace search', () => {
    const label = `x${' '.repeat(100_000)}x`;
    const table = comparisonToMarkdown({
      measures: [{ key: 'x', label, digits: 0 }],
      scenarios,
      comparison: { one: { x: { a: 1, b: 2, delta: 1, percent: 100 } } },
      labels: { a: 'A', b: 'B' },
    });
    expect(table).toContain(label);
  });

  it('ignores inherited scenario and measure properties', () => {
    const table = comparisonToMarkdown({
      measures: [{ key: 'constructor', label: 'missing', digits: 0 }],
      scenarios,
      comparison: { one: {} },
      labels: { a: 'A', b: 'B' },
    });
    expect(table.split('\n')).toHaveLength(2);
    expect(
      compareSummaries({}, {}, [{ name: 'constructor', about: '' }], measures)
    ).toEqual({ constructor: {} });
  });

  it('signs the change and rounds each measure to its digits', () => {
    const table = comparisonToMarkdown({
      measures,
      scenarios,
      comparison: compareSummaries(
        { one: { peakRssMb: spread(200), heapMb: spread(17.1) } },
        { one: { peakRssMb: spread(210), heapMb: spread(17.1) } },
        scenarios,
        measures
      ),
      labels: { a: 'A', b: 'B' },
    });
    expect(table.split('\n')).toEqual([
      '| Scenario | Measure | A | B | Change | Change (%) |',
      '| --- | --- | ---: | ---: | ---: | ---: |',
      '| `one` | Peak RSS (MB) | 200 | 210 | +10 | +5% |',
      '| `one` | Heap (MB) | 17.1 | 17.1 | 0.0 | 0% |',
    ]);
  });
});

describe('parityProblems', () => {
  const labels = { a: 'A', b: 'B' };
  const same = { markup: 'm', png: 'p' };

  it('passes identical drawings', () => {
    expect(parityProblems({ x: same }, { x: { ...same } }, labels)).toEqual([]);
  });

  it('names each example that differs, and what differs', () => {
    expect(
      parityProblems(
        { 'xy#0 dark': same, 'xy#1 dark': same, 'xy#2 dark': same },
        {
          'xy#0 dark': { markup: 'm', png: 'q' },
          'xy#1 dark': { markup: 'n', png: 'q' },
          'xy#2 dark': same,
        },
        labels
      )
    ).toEqual(['xy#0 dark: PNG differ', 'xy#1 dark: markup and PNG differ']);
  });

  it('fails an example either side failed to draw, even when both did', () => {
    const failed = { failed: 'body[0].label is required' };
    expect(
      parityProblems({ x: failed, y: same }, { x: failed, y: failed }, labels)
    ).toEqual([
      'x: failed with A: body[0].label is required; failed with B: body[0].label is required',
      'y: failed with B: body[0].label is required',
    ]);
  });

  it('treats constructor as missing unless it is an own example', () => {
    expect(parityProblems({}, { constructor: same }, labels)).toEqual([
      'constructor: drawn only with B',
    ]);
  });

  it('names an example only one side drew', () => {
    expect(parityProblems({ a: same }, { b: same }, labels)).toEqual([
      'a: drawn only with A',
      'b: drawn only with B',
    ]);
  });
});

describe('parsePair', () => {
  it('splits at the first =', () => {
    expect(parsePair('@elastic/charts=a=b.tgz', '--swap')).toEqual({
      name: '@elastic/charts',
      value: 'a=b.tgz',
    });
  });

  it.each([undefined, 'x', '=x', 'x='])('refuses %s', (raw) => {
    expect(() => parsePair(raw, '--swap')).toThrow(/<package>=<value>/);
  });
});
