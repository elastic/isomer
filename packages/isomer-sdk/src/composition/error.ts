/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Stable codes for {@link IsomerError}, {@link CompositionValidationError},
 * and the runtime's `RegisteredViewInputError`. Hosts branch on `code`, not
 * on `message`. Codes name the condition, not the throwing module: duplicate
 * type at `definePrimitivePack`, `composePacks`, and `createIsomerRuntime` is the same
 * `DUPLICATE_PRIMITIVE_TYPE`; the message names the layer.
 */
export const ISOMER_ERROR_CODES = {
  AMBIGUOUS_FRAME: 'AMBIGUOUS_FRAME',
  AMBIGUOUS_STYLE_ADAPTER: 'AMBIGUOUS_STYLE_ADAPTER',
  AUTHOR_TYPE_MISMATCH: 'AUTHOR_TYPE_MISMATCH',
  AUTHORED_SCHEMA_REUSED: 'AUTHORED_SCHEMA_REUSED',
  COMPOSITION_INVALID: 'COMPOSITION_INVALID',
  CYCLIC_COMPOSITION: 'CYCLIC_COMPOSITION',
  DUPLICATE_AUTHORED_CHILD: 'DUPLICATE_AUTHORED_CHILD',
  DUPLICATE_ENHANCEMENT: 'DUPLICATE_ENHANCEMENT',
  DUPLICATE_FORMAT: 'DUPLICATE_FORMAT',
  DUPLICATE_PACK_ID: 'DUPLICATE_PACK_ID',
  DUPLICATE_PRIMITIVE_TYPE: 'DUPLICATE_PRIMITIVE_TYPE',
  DUPLICATE_SURFACE: 'DUPLICATE_SURFACE',
  DUPLICATE_VIEW: 'DUPLICATE_VIEW',
  DUPLICATE_VIEW_EXAMPLE: 'DUPLICATE_VIEW_EXAMPLE',
  EMPTY_FRAMES: 'EMPTY_FRAMES',
  EMPTY_PACK: 'EMPTY_PACK',
  EMPTY_PACKS: 'EMPTY_PACKS',
  EMPTY_PAGES: 'EMPTY_PAGES',
  EMPTY_VOCABULARY: 'EMPTY_VOCABULARY',
  ENHANCEMENT_ROOT_MISSING: 'ENHANCEMENT_ROOT_MISSING',
  EXPECTED_AUTHOR_COMPONENT: 'EXPECTED_AUTHOR_COMPONENT',
  EXPECTED_JSX_ELEMENT: 'EXPECTED_JSX_ELEMENT',
  EXPECTED_TEXT_CHILDREN: 'EXPECTED_TEXT_CHILDREN',
  INCOMPATIBLE_STYLE_COLLECTOR: 'INCOMPATIBLE_STYLE_COLLECTOR',
  INPUT_NOT_PLAIN_DATA: 'INPUT_NOT_PLAIN_DATA',
  INPUT_OVER_BUDGET: 'INPUT_OVER_BUDGET',
  INVALID_BASE_URL: 'INVALID_BASE_URL',
  INVALID_BODY_NODE: 'INVALID_BODY_NODE',
  INVALID_FRAME_BODY: 'INVALID_FRAME_BODY',
  INVALID_INPUT_BUDGET: 'INVALID_INPUT_BUDGET',
  INVALID_PACK_GROUPS: 'INVALID_PACK_GROUPS',
  INVALID_PACK_VERSION: 'INVALID_PACK_VERSION',
  INVALID_SURFACE_NAME: 'INVALID_SURFACE_NAME',
  MISSING_AUTHORED_TEXT: 'MISSING_AUTHORED_TEXT',
  MISSING_STYLE_ADAPTER: 'MISSING_STYLE_ADAPTER',
  RESERVED_NODE_FIELD: 'RESERVED_NODE_FIELD',
  UNEXPECTED_CHILDREN: 'UNEXPECTED_CHILDREN',
  UNKNOWN_FRAME: 'UNKNOWN_FRAME',
  UNKNOWN_PRIMITIVE_TYPE: 'UNKNOWN_PRIMITIVE_TYPE',
  UNKNOWN_SURFACE: 'UNKNOWN_SURFACE',
  UNKNOWN_VIEW: 'UNKNOWN_VIEW',
  UNSUPPORTED_CHILD_PATH: 'UNSUPPORTED_CHILD_PATH',
  VIEW_INPUT_INVALID: 'VIEW_INPUT_INVALID',
  VOCABULARY_UNRESOLVED: 'VOCABULARY_UNRESOLVED',
} as const;

/** One of {@link ISOMER_ERROR_CODES}. */
export type IsomerErrorCode =
  (typeof ISOMER_ERROR_CODES)[keyof typeof ISOMER_ERROR_CODES];

/**
 * Thrown for construction and authoring failures that are not a
 * `CompositionValidationError`.
 *
 * Identify it with {@link isIsomerError}, never `instanceof`: the SDK ships
 * both ESM and CJS builds, so a host can hold two copies of this class and an
 * identity check would miss one.
 */
export class IsomerError extends Error {
  readonly code: IsomerErrorCode;

  constructor(code: IsomerErrorCode, message: string) {
    super(message);
    this.name = 'IsomerError';
    this.code = code;
  }
}

const ERROR_CODES: ReadonlySet<unknown> = new Set(
  Object.values(ISOMER_ERROR_CODES)
);

/** Whether `code` is one of {@link ISOMER_ERROR_CODES}. */
export const isIsomerErrorCode = (code: unknown): code is IsomerErrorCode =>
  ERROR_CODES.has(code);

/** `error`'s `name` and `code`, when it is an object that has them. */
export const errorFields = (
  error: unknown
): { name: unknown; code: unknown } | undefined =>
  typeof error === 'object' && error !== null
    ? {
        name: (error as { name?: unknown }).name,
        code: (error as { code?: unknown }).code,
      }
    : undefined;

/**
 * Whether `error` is an {@link IsomerError} from any copy of the SDK: its
 * `name` is `IsomerError` and its `code` one of {@link ISOMER_ERROR_CODES}
 * (`code`, when given). Checks no identity, so it holds across the ESM and CJS
 * builds.
 */
export const isIsomerError = (
  error: unknown,
  code?: IsomerErrorCode
): error is IsomerError => {
  const fields = errorFields(error);
  return (
    fields?.name === 'IsomerError' &&
    isIsomerErrorCode(fields.code) &&
    (code === undefined || fields.code === code)
  );
};
