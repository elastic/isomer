/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTakumiImageBackend,
  type LayoutBox,
} from '@elastic/isomer-image-takumi';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import {
  type Composition,
  NODE_ANCHOR_ATTRIBUTE,
  type PrimitiveNode,
} from '@elastic/isomer-sdk';
import { serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { escapeMrkdwn } from '@elastic/isomer-sdk/slack';
import { describe, expect, it } from 'vitest';

import { renderedHtmlElementTexts } from '../../content_parity.fixtures';
import { slideFonts } from '../../examples/fonts';
import { previewSlide } from '../../examples/preview_slide';
import { slideDeckFrame, slidesPack } from '../../pack';
import { code as codeTheme, codeDenseAfter } from '../../theme/components/code';
import { diffLineMaxLength, diffMaxLines } from '../../theme/components/diff';
import { frameContentWidth } from '../../theme/components/frame';
import { slideDistillery } from '../../theme/distillery';
import { scalePx } from '../../theme/scale';
import { authoredTextMaxLength } from '../authored_text';
import { paneWidths } from '../slide_split_layout/pane_layout';
import type { SlideSplitLayoutNode } from '../slide_split_layout/types';

import { configExample, denseExample, example, examples } from './examples';
import {
  markdown as markdownContent,
  slack,
  slideDiffPrimitive,
  text,
} from './index';
import { diffLines, type SlideDiffLine, type SlideDiffNode } from './schema';

const { schema } = slideDiffPrimitive;

const runtime = createIsomerRuntime({
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
});

const markdown = (node: SlideDiffNode): string =>
  serializeMarkdown(markdownContent(node));

const compose = (node: PrimitiveNode): Composition => ({
  type: 'view',
  body: [{ type: 'slideFrame', body: [node] } as PrimitiveNode],
});

const rangesOf = (lines: SlideDiffLine[], op: SlideDiffLine['op']) =>
  lines
    .flatMap((line, index) => (line.op === op ? [index + 1] : []))
    .join(', ');

const diffOf = (lines: SlideDiffLine[], file?: string): SlideDiffNode => {
  const remove = rangesOf(lines, 'remove');
  const add = rangesOf(lines, 'add');
  return {
    type: 'slideDiff',
    ...(file ? { file } : {}),
    text: lines.map(({ text }) => text).join('\n'),
    ...(remove ? { remove } : {}),
    ...(add ? { add } : {}),
  };
};

const errorPaths = (node: unknown) =>
  runtime
    .validate(compose(node as PrimitiveNode))
    .errors.map(({ path, message }) => `${path}: ${message}`);

const { marker, markerLabel } = slideDistillery.tokens.diff;

describe('slideDiff schema', () => {
  it(`holds one to ${diffMaxLines} lines`, () => {
    expect(schema.safeParse(diffOf([])).success).toBe(false);
    expect(
      schema.safeParse(
        diffOf(Array<SlideDiffLine>(diffMaxLines + 1).fill({ text: 'x' }))
      ).success
    ).toBe(false);
    expect(examples.every((node) => schema.safeParse(node).success)).toBe(true);
  });

  it.each(
    ['\r', '\u2028', '\u2029'].map((mark) => [JSON.stringify(mark), mark])
  )('rejects lines split by %s', (_name, mark) => {
    expect(errorPaths(diffOf([{ text: `one${mark}two` }]))).toEqual([
      'body[0].body[0].text: separate lines with a line feed',
    ]);
  });

  it('reads `add` and `remove` as ranges of body lines', () => {
    const body = { type: 'slideDiff', text: 'a\nb\nc\nd' } as const;
    expect(diffLines({ ...body, remove: '1', add: '2-3' })).toEqual([
      { text: 'a', op: 'remove' },
      { text: 'b', op: 'add' },
      { text: 'c', op: 'add' },
      { text: 'd' },
    ]);
    expect(errorPaths({ ...body, add: '4-5' })).toEqual([
      'body[0].body[0].add: each changed line must be a line of the body',
    ]);
    expect(errorPaths({ ...body, remove: '0' })).toEqual([
      'body[0].body[0].remove: each changed line must be a line of the body',
    ]);
    expect(errorPaths({ ...body, remove: '1-2', add: '2' })).toEqual([
      'body[0].body[0].add: a line cannot be both added and removed',
    ]);
    expect(errorPaths({ ...body, add: '3-2' })).toEqual([
      'body[0].body[0].add: a range runs from its lower number to its higher one',
    ]);
  });

  it('numbers the file after the change, leaving removed lines unnumbered', () => {
    expect(
      text({
        type: 'slideDiff',
        text: 'a\nb\nc',
        remove: '2',
        lineNumbers: { start: 9 },
      }).split('\n')
    ).toEqual([' 9   a', '    -b', '10   c']);
  });

  it('takes the gutter out of the columns a line holds', () => {
    const max = diffLineMaxLength(false, frameContentWidth, true);
    const node = diffOf([{ text: 'x'.repeat(max - 3) }]);
    expect(errorPaths({ ...node, lineNumbers: true })).toEqual([]);
    expect(errorPaths({ ...node, lineNumbers: { start: 10 } })).toEqual([
      `body[0].body[0].text: a line is wider than its panel: at most ${max} columns, less its line-number gutter, a wide glyph counting as two`,
    ]);
  });

  it('rejects a tab, whose width depends on the renderer', () => {
    expect(errorPaths(diffOf([{ text: '\tindented' }]))).toEqual([
      'body[0].body[0].text: indent with spaces, not tabs',
    ]);
  });

  it('takes a line that fills the panel and reports the limit past it', () => {
    const regular = diffLineMaxLength(false);
    expect(errorPaths(diffOf([{ text: 'x'.repeat(regular) }]))).toEqual([]);
    expect(errorPaths(diffOf([{ text: 'x'.repeat(regular + 1) }]))).toEqual([
      `body[0].body[0].text: a line is wider than its panel: at most ${regular} columns, a wide glyph counting as two`,
    ]);
    const dense = diffLineMaxLength(true);
    expect(
      errorPaths(
        diffOf([
          { text: 'x'.repeat(dense + 1) },
          ...Array<SlideDiffLine>(codeDenseAfter).fill({ text: 'y' }),
        ])
      )
    ).toEqual([
      `body[0].body[0].text: a line is wider than its panel: at most ${dense} columns once there are more than ${codeDenseAfter} lines, a wide glyph counting as two`,
    ]);
  });

  it('pins the dense example at the most lines it holds', () => {
    expect(diffLines(denseExample)).toHaveLength(diffMaxLines);
  });

  it('measures a line at the input-size guard and refuses one past it unmeasured', () => {
    expect(
      errorPaths(diffOf([{ text: 'x'.repeat(authoredTextMaxLength) }]))
    ).toEqual([expect.stringMatching(/text: a line is wider than its panel/)]);
    expect(
      errorPaths(diffOf([{ text: `\t${'x'.repeat(authoredTextMaxLength)}` }]))
    ).toEqual([
      `body[0].body[0].text: must be at most ${authoredTextMaxLength} characters`,
    ]);
  });

  it('reads no line past its count', () => {
    expect(
      errorPaths(
        diffOf(Array<SlideDiffLine>(diffMaxLines + 1).fill({ text: '\tx\r' }))
      )
    ).toEqual([`body[0].body[0].text: at most ${diffMaxLines} lines`]);
  });

  it('counts a wide glyph as two columns', () => {
    const wide = '漢'.repeat(Math.floor(diffLineMaxLength(false) / 2));
    expect(errorPaths(diffOf([{ text: wide }]))).toEqual([]);
    expect(errorPaths(diffOf([{ text: `${wide}漢` }]))).toHaveLength(1);
  });
});

describe('slideDiff output', () => {
  it('prefixes each line in text with the marker the slide draws', () => {
    expect(text(example).split('\n')).toEqual([
      'refund.ts · before and after',
      '12   export const refund = async (order: Order) => {',
      '    -  await fraud.check(order);',
      '13     await ledger.write(order.id, -order.total);',
      '14  +  await fraud.check(order);',
      '15     return notify(order.customer);',
      '16   };',
    ]);
  });

  it('fences the lines as diff in markdown', () => {
    expect(markdown(configExample).split('\n')).toEqual([
      '```diff',
      ' checkout:',
      '-  timeout: 30s',
      '+  timeout: 10s',
      '+  retries: 3',
      ' ',
      '   currency: EUR',
      '```',
    ]);
  });

  it('keeps a whitespace-only change visible', () => {
    expect(
      text(
        diffOf([
          { text: 'total: 3 ', op: 'remove' },
          { text: 'total: 3', op: 'add' },
        ])
      ).split('\n')
    ).toEqual(['-total: 3 ', '+total: 3']);
  });

  it('lengthens the fence past a backtick run in a line', () => {
    expect(markdown(diffOf([{ text: '```js', op: 'add' }]))).toMatch(
      /^````diff\n/
    );
  });

  it('puts the lines in a Slack code block under the caption', () => {
    expect(slack(example)).toEqual([
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `refund.ts · before and after\n\`\`\`\n${escapeMrkdwn(text({ ...example, file: undefined }))}\n\`\`\``,
        },
      },
    ]);
  });
});

describe('slideDiff in Slack past a section', () => {
  it('keeps a long caption and the lines whole in rich text', () => {
    const file = '&'.repeat(3000);
    expect(slack(diffOf([{ text: 'x', op: 'add' }], file))).toEqual([
      {
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_section',
            elements: [{ type: 'text', text: file }],
          },
          {
            type: 'rich_text_preformatted',
            elements: [{ type: 'text', text: `${marker.add.value}x` }],
          },
        ],
      },
    ]);
  });
});

describe('slideDiff in the DOM', () => {
  const panelOf = (node: SlideDiffNode) =>
    /<pre[^>]*>([\s\S]*?)<\/pre>/.exec(
      runtime.surfaces.html.render(compose(node)).html
    )?.[1] ?? '';
  const panelTextOf = (node: SlideDiffNode) =>
    renderedHtmlElementTexts(
      runtime.surfaces.html.render(compose(node)).html,
      'pre'
    )[0] ?? '';

  it.each(examples.map((node, index) => [index, node] as const))(
    'example %i reads as its unified form, blank lines too',
    (_index, node) => {
      expect(panelTextOf(node)).toBe(text({ ...node, file: undefined }));
    }
  );

  it.each(examples.map((node, index) => [index, node] as const))(
    'example %i marks each change in words and markup, not color alone',
    (_index, node) => {
      const html = panelOf(node);
      const count = (op: SlideDiffLine['op']) =>
        diffLines(node).filter((line) => line.op === op).length;
      for (const op of ['add', 'remove'] as const) {
        expect(
          html.split(`role="img" aria-label="${markerLabel[op].value}"`)
            .length - 1
        ).toBe(count(op));
      }
      expect(html.match(/<ins[\s>]/g)?.length ?? 0).toBe(count('add'));
      expect(html.match(/<del[\s>]/g)?.length ?? 0).toBe(count('remove'));
    }
  );

  it('draws the marker glyph the text surface prints', () => {
    const html = panelOf(example);
    expect(html).toContain(`>${marker.add.value}</span>`);
    expect(html).toContain(`>${marker.remove.value}</span>`);
  });
});

describe('slideDiff sizing', () => {
  const [pane] = paneWidths(frameContentWidth, 'even', 'gap');
  const inPane = (node: SlideDiffNode): SlideSplitLayoutNode => ({
    type: 'slideSplitLayout',
    panes: [
      { items: [node] },
      { items: [{ type: 'slideBulletList', items: ['One'] }] },
    ],
  });
  const html = (node: PrimitiveNode) =>
    runtime.surfaces.html.render(compose(node)).html;
  const density = (node: PrimitiveNode) =>
    /code-(dense|regular)\b/.exec(html(node))?.[1];

  it('takes the dense size past the regular line count, and only then', () => {
    const lines = (count: number) =>
      Array<SlideDiffLine>(count).fill({ text: 'x' });
    expect(density(diffOf(lines(codeDenseAfter)))).toBe('regular');
    expect(density(diffOf(lines(codeDenseAfter + 1)))).toBe('dense');
  });

  it('holds each line open at the leading of its size', () => {
    const lines = (count: number) =>
      Array<SlideDiffLine>(count).fill({ text: 'x' });
    expect(html(diffOf(lines(codeDenseAfter)))).toMatch(/code-regularLine/);
    expect(html(diffOf(lines(codeDenseAfter)))).not.toMatch(/code-denseLine/);
    expect(html(diffOf(lines(codeDenseAfter + 1)))).toMatch(/code-denseLine/);
    expect(html(diffOf(lines(codeDenseAfter + 1)))).not.toMatch(
      /code-regularLine/
    );
  });

  it('takes the dense size when a line would clip at the pane width, and only then', () => {
    const fits = 'x'.repeat(diffLineMaxLength(false, pane));
    const clips = `${fits}x`;
    expect(clips.length).toBeLessThanOrEqual(diffLineMaxLength(true, pane));
    expect(density(diffOf([{ text: clips }]))).toBe('regular');
    expect(density(inPane(diffOf([{ text: fits }])))).toBe('regular');
    expect(density(inPane(diffOf([{ text: clips }])))).toBe('dense');
  });

  it('holds no characters, never fewer, in a layout narrower than its chrome', () => {
    for (const dense of [false, true]) {
      expect(diffLineMaxLength(dense, 0)).toBe(0);
      expect(diffLineMaxLength(dense, 40)).toBe(0);
    }
  });

  it('draws that line inside its panel', async () => {
    const takumi = createTakumiImageBackend({ fonts: slideFonts });
    const clips = 'x'.repeat(diffLineMaxLength(false, pane) + 1);
    const layout = await takumi.measure(
      runtime.surfaces.snapshot.render(
        compose(inPane(diffOf([{ text: clips }]))),
        {
          anchors: true,
        }
      )
    );
    const boxes = (box: LayoutBox): LayoutBox[] => [
      box,
      ...box.children.flatMap(boxes),
    ];
    const root = boxes(layout).find(
      ({ attributes }) => attributes?.[NODE_ANCHOR_ATTRIBUTE] === 'slideDiff'
    )!;
    const run = boxes(root)
      .flatMap(({ runs }) => runs)
      .find(({ text }) => text.includes('xxx'))!;
    const inner =
      root.x +
      root.width -
      scalePx(codeTheme.border) -
      scalePx(codeTheme.paddingX);
    expect(run.x + run.width).toBeLessThanOrEqual(inner + 1);
  });
});

describe('slideDiff at its bounds', () => {
  const takumi = createTakumiImageBackend({ fonts: slideFonts });
  const descendants = (box: LayoutBox): LayoutBox[] =>
    box.children.flatMap((child) => [child, ...descendants(child)]);
  const anchored = (box: LayoutBox, type: string) =>
    [box, ...descendants(box)].find(
      ({ attributes }) => attributes?.[NODE_ANCHOR_ATTRIBUTE] === type
    )!;
  const tolerance = 1;

  it.each([
    ['regular', codeDenseAfter, diffLineMaxLength(false)],
    ['dense', diffMaxLines, diffLineMaxLength(true)],
  ])(
    'draws the most %s lines a panel holds under a heading, unclipped',
    async (_name, count, width) => {
      const node = diffOf(
        Array.from({ length: count }, (_, index) => ({
          text: 'x'.repeat(width),
          ...(index % 3 === 0 ? { op: 'add' as const } : {}),
        })),
        'order.json · after the refund'
      );
      const layout = await takumi.measure(
        runtime.surfaces.snapshot.render(previewSlide(node), { anchors: true })
      );
      const body = anchored(layout, 'slideFrame').children[0]!.children[0]!;
      const root = anchored(layout, 'slideDiff');
      const textEnd = root.x + root.width - scalePx(codeTheme.paddingX);
      expect(
        descendants(root).filter(
          ({ y, height }) => y + height > body.y + body.height + tolerance
        )
      ).toEqual([]);
      expect(
        descendants(root)
          .flatMap(({ runs = [] }) => runs)
          .filter(({ x, width: run }) => x + run > textEnd + tolerance)
      ).toEqual([]);
    }
  );
});
