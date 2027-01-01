/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// What builds a runtime from packs: dispatch, validation, schemas, and the
// walks over a composition. The error classes and codes are on `.` too.

export {
  type ChildNodeRef,
  type ChildNodeWalker,
  type IsomerErrorCode,
  type ValidationError,
  ISOMER_ERROR_CODES,
  MAX_REPORTED_ERRORS,
  SURFACE_NAME_PATTERN,
  SURFACE_NAMES,
  CompositionValidationError,
  createChildNodeWalker,
  formatValidationError,
  formatValidationErrors,
  isCompositionValidationError,
  isIsomerError,
  IsomerError,
  mapCompositionNodes,
} from '../composition';
export {
  type AnySurfaceDefinition,
  type BoundFrame,
  type SurfaceDefinition,
  bindFrame,
  formatZodIssues,
} from '../define';
export {
  type HostCapabilities,
  type SurfaceSupport,
  composePacks,
  describeCapabilities,
  scopeScript,
} from '../pack';
export {
  type LayoutBox,
  type LayoutFinding,
  type PrimitiveDispatcher,
  checkLayout,
  createPrimitiveDispatcher,
} from '../render';
export {
  type AuthoringJsonSchemaOptions,
  type CheckedComposition,
  type CheckedValidationResult,
  type CompositionJsonSchemaOptions,
  type InputBudget,
  type InputBudgetCheck,
  type ParsedComposition,
  type ValidationErrorMode,
  type ValidationResult,
  type ValidationWarning,
  MAX_INPUT_CHARACTERS,
  MAX_INPUT_DEPTH,
  MAX_INPUT_VALUES,
  MAX_PACK_VERSIONS,
  authoringSchemaSubset,
  buildAuthoringJsonSchema,
  buildCompositionJsonSchema,
  checkInputBudget,
  compositionToRender,
  createCompositionParser,
  createCompositionValidator,
  getCompositionSchemaForDefinitions,
  isInputRefusal,
  warningsForSurface,
} from '../validate';
