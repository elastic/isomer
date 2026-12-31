/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiButton,
  EuiCallOut,
  EuiCodeBlock,
  EuiComboBox,
  type EuiComboBoxOptionOption,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { ViewExample } from '@elastic/isomer-runtime';
import type { Composition } from '@elastic/isomer-sdk';
import type { ValidationResult } from '@elastic/isomer-sdk/assembly';
import { css } from '@emotion/react';

import { errorMessage } from '../model/error_message';
import { isRecord } from '../model/is_record';
import { useStudio } from '../studio_context';
import { SurfaceBoard } from '../surfaces/surface_board';
import type { SurfaceView } from '../surfaces/surface_preview';
import { SurfaceViewToggle } from '../surfaces/surface_preview';
import { previewSurfaces } from '../surfaces/surface_select';

import { seedInput } from './seed_input';

type Outcome =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'built';
      composition: Composition;
      validation: ValidationResult;
    };

const parseInput = (text: string): Record<string, unknown> | string => {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : 'The input must be a JSON object.';
  } catch (error) {
    return errorMessage(error);
  }
};

const toJson = (value: unknown): string => JSON.stringify(value, null, 2);

/** Ungrouped examples in place, grouped ones under their group where it first appears. */
const exampleOptions = (
  examples: readonly ViewExample[]
): EuiComboBoxOptionOption<string>[] => {
  const options: EuiComboBoxOptionOption<string>[] = [];
  const groups = new Map<string, EuiComboBoxOptionOption<string>[]>();
  for (const { name, group } of examples) {
    const option = { label: name, value: name };
    if (group === undefined) {
      options.push(option);
      continue;
    }
    const members = groups.get(group);
    if (members) {
      members.push(option);
    } else {
      const created = [option];
      groups.set(group, created);
      options.push({
        label: group,
        isGroupLabelOption: true,
        options: created,
      });
    }
  }
  return options;
};

const Findings = ({
  color,
  title,
  items,
}: {
  color: 'danger' | 'warning';
  title: string;
  items: readonly { message: string; path?: string | undefined }[];
}) =>
  items.length ? (
    <EuiCallOut
      announceOnMount
      {...{ color, title }}
      iconType={color === 'danger' ? 'error' : 'warning'}
      size="s">
      <ul>
        {items.map(({ message, path }, index) => (
          <li key={index}>
            {path ? <code>{path}</code> : null} {message}
          </li>
        ))}
      </ul>
    </EuiCallOut>
  ) : null;

/** A registered view: its description, an input editor, and the composition `request` builds on every surface. */
export const ViewPage = ({ id }: { id: string }) => {
  const { euiTheme } = useEuiTheme();
  const {
    runtime,
    rasterizePng,
    docs: { surfaces: supported },
    theme,
  } = useStudio();
  const view = useMemo(() => runtime.viewRegistry.get(id), [runtime, id]);
  const examples = useMemo(() => view?.examples ?? [], [view]);
  const seed = useMemo(
    () => toJson(examples[0]?.input ?? seedInput(view?.inputSchema)),
    [view, examples]
  );
  const options = useMemo(() => exampleOptions(examples), [examples]);
  const [text, setText] = useState(seed);
  const textRef = useRef(text);
  textRef.current = text;
  const seeded = useRef(seed);
  const generation = useRef(0);
  const [outcome, setOutcome] = useState<Outcome>({ status: 'loading' });
  const [surfaceView, setSurfaceView] = useState<SurfaceView>('render');
  const surfaces = previewSurfaces(supported, Boolean(rasterizePng), true);
  // A view rarely knows which theme the Studio shows, so one without a theme is drawn in it.
  const shown = useMemo<Outcome>(
    () =>
      outcome.status === 'built' && !outcome.composition.theme
        ? { ...outcome, composition: { ...outcome.composition, theme } }
        : outcome,
    [outcome, theme]
  );

  const request = useCallback(
    async (source: string) => {
      // Only the latest request's outcome shows; an earlier, slower one is dropped.
      generation.current += 1;
      const current = generation.current;
      const settle = (next: Outcome) => {
        if (generation.current === current) {
          setOutcome(next);
        }
      };
      const input = parseInput(source);
      if (typeof input === 'string') {
        settle({ status: 'error', message: input });
        return;
      }
      setOutcome({ status: 'loading' });
      try {
        const { composition, validation } = await runtime.viewRegistry.request(
          id,
          undefined,
          input
        );
        // A builder that returns nothing usable leaves only the validation errors to show.
        settle(
          isRecord(composition) && Array.isArray(composition.body)
            ? { status: 'built', composition, validation }
            : {
                status: 'error',
                message:
                  validation.errors.map(({ message }) => message).join('\n') ||
                  'The view returned no composition.',
              }
        );
      } catch (error) {
        settle({
          status: 'error',
          message: errorMessage(error),
        });
      }
    },
    [runtime, id]
  );

  useEffect(() => {
    // A new seed reseeds only an untouched draft; edited text is kept and requested again.
    const untouched = textRef.current === seeded.current;
    seeded.current = seed;
    if (untouched) {
      setText(seed);
    }
    void request(untouched ? seed : textRef.current);
  }, [request, seed]);

  useEffect(
    () => () => {
      generation.current += 1;
    },
    []
  );

  if (!view) {
    return (
      <EuiCallOut color="warning" title={`No view “${id}” is registered`} />
    );
  }

  const { title, description, answers, inputSchema } = view;
  // The picked example is whichever one the editor holds, so an edit clears it.
  const picked = examples.find(({ input }) => toJson(input) === text);
  return (
    <div
      css={css`
        padding: ${euiTheme.size.l};
        overflow: auto;
        height: 100%;
      `}>
      <EuiTitle size="m">
        <h1>{title}</h1>
      </EuiTitle>
      <EuiText size="s" color="subdued">
        <p>
          <code>{id}</code> · {description}
        </p>
        {answers.length ? (
          <ul aria-label="Answers">
            {answers.map((answer) => (
              <li key={answer}>{answer}</li>
            ))}
          </ul>
        ) : null}
      </EuiText>
      <EuiSpacer size="m" />
      <EuiFlexGroup alignItems="flexStart" gutterSize="l" wrap>
        <EuiFlexItem
          grow={1}
          css={css`
            min-inline-size: 280px;
          `}>
          {examples.length ? (
            <EuiFormRow label="Example" fullWidth>
              <EuiComboBox
                fullWidth
                isClearable={false}
                placeholder="Edited input"
                singleSelection={{ asPlainText: true }}
                options={options}
                selectedOptions={
                  picked ? [{ label: picked.name, value: picked.name }] : []
                }
                onChange={([option]) => {
                  const example = examples.find(
                    ({ name }) => name === option?.value
                  );
                  if (example) {
                    const json = toJson(example.input);
                    setText(json);
                    void request(json);
                  }
                }}
              />
            </EuiFormRow>
          ) : null}
          <EuiFormRow label="Input (JSON)" fullWidth>
            <EuiTextArea
              fullWidth
              rows={14}
              spellCheck={false}
              value={text}
              onChange={({ target: { value } }) => setText(value)}
              css={css`
                font-family: ${euiTheme.font.familyCode};
              `}
            />
          </EuiFormRow>
          <EuiSpacer size="s" />
          <EuiButton size="s" fill onClick={() => void request(text)}>
            Request view
          </EuiButton>
          {inputSchema ? (
            <>
              <EuiSpacer size="m" />
              <EuiText size="xs" color="subdued">
                Input schema
              </EuiText>
              <EuiCodeBlock language="json" fontSize="s" paddingSize="s">
                {JSON.stringify(inputSchema, null, 2)}
              </EuiCodeBlock>
            </>
          ) : null}
        </EuiFlexItem>
        <EuiFlexItem
          grow={3}
          css={css`
            min-inline-size: 320px;
          `}>
          {shown.status === 'loading' ? (
            <EuiLoadingSpinner size="l" />
          ) : shown.status === 'error' ? (
            <EuiCallOut
              announceOnMount
              color="danger"
              iconType="error"
              title="The view could not be built">
              <p>{shown.message}</p>
            </EuiCallOut>
          ) : (
            <>
              <Findings
                color="danger"
                title="Validation errors"
                items={shown.validation.errors}
              />
              <Findings
                color="warning"
                title="Validation warnings"
                items={shown.validation.warnings}
              />
              <EuiSpacer size="m" />
              <SurfaceViewToggle
                view={surfaceView}
                onChange={setSurfaceView}
                legend="Output view"
              />
              <EuiSpacer size="m" />
              <SurfaceBoard
                surfaces={surfaces}
                headingLevel={2}
                composition={shown.composition}
                validation={shown.validation}
                view={surfaceView}
                zoom="fit"
              />
            </>
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};
