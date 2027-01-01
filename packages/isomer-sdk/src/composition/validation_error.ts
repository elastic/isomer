/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ISOMER_ERROR_CODES, type IsomerErrorCode } from './error';
import { nameText } from './one_line';

/**
 * One fatal validation finding.
 *
 * `path` locates the offending value (`body[3].items[0].label`) and is empty
 * for a finding about the document as a whole. `message` is a predicate
 * (`is required`, `must be one of: a, b`) so the two read as one sentence
 * through {@link formatValidationError}.
 */
export interface ValidationError {
  path: string;
  message: string;
  /** The `type` of the innermost primitive node `path` lands in, when there is one. */
  nodeType?: string;
  /** Set only on a refusal from `checkInputBudget`: `INPUT_OVER_BUDGET` or `INPUT_NOT_PLAIN_DATA`. */
  code?: IsomerErrorCode;
}

/** `<path> (in <nodeType>) <message>`, or the message alone for a root finding. */
export const formatValidationError = ({
  path,
  message,
  nodeType,
}: ValidationError): string => {
  if (!path) {
    return message;
  }
  return nodeType === undefined
    ? `${path} ${message}`
    : `${path} (in ${nameText(nodeType)}) ${message}`;
};

/** How many findings {@link formatValidationErrors} prints before it summarizes the rest. */
export const MAX_REPORTED_ERRORS = 20;

/** The first {@link MAX_REPORTED_ERRORS} findings through {@link formatValidationError}, then one line counting the rest. */
export const formatValidationErrors = (
  errors: readonly ValidationError[]
): string[] => {
  const shown = errors.slice(0, MAX_REPORTED_ERRORS).map(formatValidationError);
  const more = errors.length - shown.length;
  return more > 0
    ? [...shown, `…and ${more} more errors; repair these and validate again`]
    : shown;
};

/**
 * Thrown when a `Composition` fails validation, carrying every finding
 * rather than only the first.
 *
 * Identify it with {@link isCompositionValidationError}, never `instanceof`:
 * the SDK ships both ESM and CJS builds, so a host can hold two copies of this
 * class and an identity check would miss one.
 */
export class CompositionValidationError extends Error {
  readonly code = ISOMER_ERROR_CODES.COMPOSITION_INVALID;
  readonly errors: ValidationError[];

  constructor(errors: ValidationError[]) {
    super(
      `Invalid Composition:\n  ${
        formatValidationErrors(errors).join('\n  ') || '(no detail)'
      }`
    );
    this.name = 'CompositionValidationError';
    this.errors = errors;
  }
}

/**
 * Whether `error` is a {@link CompositionValidationError} from any copy of the
 * SDK: its `name` is `CompositionValidationError`, its `code`
 * `COMPOSITION_INVALID`, its `message` a string, and its `errors` an array.
 */
export const isCompositionValidationError = (
  error: unknown
): error is CompositionValidationError => {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const fields = error as Record<string, unknown>;
  return (
    fields.name === 'CompositionValidationError' &&
    fields.code === ISOMER_ERROR_CODES.COMPOSITION_INVALID &&
    typeof fields.message === 'string' &&
    Array.isArray(fields.errors)
  );
};
