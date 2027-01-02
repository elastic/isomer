/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  slideDeckFrame,
  slidesAuthoringGuide,
  slidesAuthoringRules,
  slidesPack,
} from '@elastic/isomer-primitives-slides';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition } from '@elastic/isomer-sdk';
import {
  buildJsxShim,
  checkComposition,
  printCompositionJsx,
} from '@elastic/isomer-sdk/author';
import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';

import { jsonFormat, jsxFormat } from './formats';
import { formatReport } from './report';
import { runEvals } from './run';
import type {
  AnswerabilityVerdict,
  EvalCase,
  EvalFormat,
  EvalReport,
} from './types';

/**
 * The JSX-versus-JSON experiment: the slides corpus's cases, answered once in
 * each format by the same model from prompts that differ only in syntax, and
 * replayed through `runEvals` to committed baselines. See the package docs'
 * "Authoring formats".
 */

const corpusDir = fileURLToPath(new URL('../corpus/slides/', import.meta.url));
const dir = fileURLToPath(
  new URL('../corpus/slides-formats/', import.meta.url)
);
const read = (path: string) => readFileSync(path, 'utf8');

const { cases } = JSON.parse(read(`${corpusDir}corpus.json`)) as {
  cases: EvalCase[];
};
const { verdicts } = JSON.parse(read(`${dir}judgments.json`)) as {
  verdicts: Record<string, { verdict: AnswerabilityVerdict; rendered: string }>;
};

const runtime = createIsomerRuntime({
  packs: [slidesPack],
  frames: { slide: slideDeckFrame },
});

const formats: Record<string, EvalFormat> = {
  json: jsonFormat,
  jsx: jsxFormat,
};

const bytes = (text: string) => Buffer.byteLength(text, 'utf8');
const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');
const round = (value: number | undefined) =>
  value === undefined ? undefined : Math.round(value * 1000) / 1000;

const replay = async (name: string) => {
  const prompts = new Set<string>();
  const missingRecordings: string[] = [];
  const staleJudgments: string[] = [];
  const report = await runEvals({
    runtime,
    corpus: cases,
    format: formats[name],
    profile: 'compose-from-primitives',
    guide: slidesAuthoringGuide,
    rules: slidesAuthoringRules.map((rule) => `- ${rule}`).join('\n'),
    frame: slideDeckFrame,
    generate: ({ evalCase, prompt, attempt }) => {
      prompts.add(prompt);
      const file = `${name}/answers/${evalCase.id}.${attempt}.txt`;
      if (!existsSync(`${dir}${file}`)) {
        missingRecordings.push(file);
        return Promise.resolve('');
      }
      return Promise.resolve(read(`${dir}${file}`));
    },
    judge: ({ evalCase, rendered }) => {
      const recorded = verdicts[`${name}/${evalCase.id}`];
      if (recorded?.rendered !== rendered) {
        staleJudgments.push(evalCase.id);
      }
      return Promise.resolve(recorded?.verdict ?? 'no');
    },
  });
  expect(prompts.size).toBe(1);
  const [prompt = ''] = prompts;
  return { prompt, report, missingRecordings, staleJudgments };
};

const summarize = (report: EvalReport) => ({
  totals: {
    ...report.totals,
    meanSelectionF1: round(report.totals.meanSelectionF1),
    rawBytes: report.results.reduce(
      (sum, { payload }) => sum + payload.rawBytes,
      0
    ),
  },
  cases: report.results.map(
    ({ caseId, validity, selection, expected, payload, answerability }) => ({
      id: caseId,
      parsed: validity.parsed,
      valid: validity.valid,
      validAfterRetry: validity.validAfterRetry,
      firstAttemptErrors: validity.errors,
      f1: round(selection?.f1),
      expectedHit: expected?.hit,
      rawBytes: payload.rawBytes,
      answerability: answerability?.verdict,
    })
  ),
});

describe('authoring formats on the slides corpus', () => {
  it.each(Object.keys(formats))(
    'replays the %s answers to the committed baseline',
    async (name) => {
      const { prompt, report, missingRecordings, staleJudgments } =
        await replay(name);

      await expect(prompt).toMatchFileSnapshot(
        `../corpus/slides-formats/${name}/prompt.txt`
      );
      const baseline = {
        promptSha256: sha256(prompt),
        missingRecordings,
        staleJudgments,
        ...summarize(report),
      };
      await expect(
        `${JSON.stringify(baseline, null, 2)}\n`
      ).toMatchFileSnapshot(`../corpus/slides-formats/${name}/baseline.json`);
      await expect(`${formatReport(report)}\n`).toMatchFileSnapshot(
        `../corpus/slides-formats/${name}/baseline.txt`
      );
    }
  );

  it('keeps the JSX prompt to the JSON prompt but for its syntax', async () => {
    const [json, jsx] = await Promise.all([replay('json'), replay('jsx')]);
    const sections = (prompt: string) =>
      prompt
        .split(/^(?=## )/m)
        .filter(
          (section) => !/^## (Writing JSX|Primitive catalog)/.test(section)
        );

    expect(sections(jsx.prompt).slice(1)).toEqual(
      sections(json.prompt).slice(1)
    );
  });

  describe('goldens', () => {
    const schemas = new Map(
      runtime.primitives.map(({ type, schema }) => [type, schema as ZodType])
    );
    const env = {
      shim: buildJsxShim(runtime.primitives),
      schemaFor: (type: string) => schemas.get(type),
    };
    const goldens = cases.flatMap(({ id, golden }) =>
      golden === undefined ? [] : [[id, golden] as const]
    );
    const printJsx = ({ type: _type, body, ...root }: Composition) =>
      printCompositionJsx(body, env, { root });

    it.each(goldens)(
      'reads %s back from its printed JSX to the same checked composition',
      (_id, golden) => {
        const attempt = jsxFormat.parse(
          `\`\`\`jsx\n${printJsx(golden)}\n\`\`\``,
          runtime
        );
        expect(attempt.parsed).toBe(true);
        const check = checkComposition(
          runtime,
          attempt.parsed ? attempt.value : undefined,
          slideDeckFrame
        );
        expect(check).toEqual(
          checkComposition(runtime, golden, slideDeckFrame)
        );
      }
    );

    it('sizes each golden in both syntaxes', async () => {
      const rows = goldens.map(([id, golden]) => {
        const jsx = printJsx(golden);
        return {
          id,
          minifiedJson: bytes(JSON.stringify(golden)),
          indentedJson: bytes(JSON.stringify(golden, null, 2)),
          jsx: bytes(jsx),
          jsxUnindented: bytes(
            jsx
              .split('\n')
              .map((line) => line.trim())
              .join('\n')
          ),
        };
      });
      const total = Object.fromEntries(
        (['minifiedJson', 'indentedJson', 'jsx', 'jsxUnindented'] as const).map(
          (key) => [key, rows.reduce((sum, row) => sum + row[key], 0)]
        )
      );
      await expect(
        `${JSON.stringify({ total, goldens: rows }, null, 2)}\n`
      ).toMatchFileSnapshot('../corpus/slides-formats/golden_sizes.json');
    });
  });
});
