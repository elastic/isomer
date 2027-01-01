/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, type ZodType } from 'zod';

import {
  type AnyPrimitiveDefinition,
  SURFACE_NAME_SCHEMA_KEY,
} from '../define/primitive_module';

import {
  buildCompositionSchema,
  resolveVocabulary,
} from './composition_schema';
import { isJsonObject } from './json_helpers';

/** A JSON Schema document, as the schema builders emit it. */
export type JsonSchema = Record<string, unknown>;

/** Options for {@link buildCompositionJsonSchema}. */
export interface CompositionJsonSchemaOptions {
  /** Base URI for the emitted schema, which `$ref`s resolve against. */
  $id?: string;
  /** Reaches the model, so it keeps the word "view". Defaults to `'View'`. */
  title?: string;
  /** Reaches the model too, so write it as guidance rather than as a type note. */
  description?: string;
  /**
   * Extra schemas to name in `$defs`, for types a pack references by `$ref`.
   * Each `id` becomes the `$defs` key, so it must be unique.
   */
  extraDefs?: readonly { schema: ZodType; id: string }[];
  /** `ref` gives a repeated schema its own `$def`; `inline` repeats it. Defaults to `ref`. */
  reused?: 'ref' | 'inline';
}

/**
 * Projects the composition schema to JSON Schema draft 2020-12, for hosts
 * that validate outside TypeScript.
 *
 * `$defs` are named per primitive type, plus `bodyNode` for the union, and two
 * different schemas under one name throw. It is the shape `validate` accepts,
 * so an object a parse strips unknown keys from, such as `meta`, stays open.
 * A refinement, the input budget and duplicate ids are not in it, and a
 * `.pipe` or `.transform` projects one side only, which can be looser or
 * stricter than `validate`. Agent-facing prompt text uses
 * `buildAuthoringJsonSchema` instead.
 */
export const buildCompositionJsonSchema = (
  definitions: readonly AnyPrimitiveDefinition[],
  options: CompositionJsonSchemaOptions = {}
): JsonSchema =>
  withoutSurfaceNameMarks(
    projectCompositionJsonSchema(definitions, options, 'input')
  );

// Only the annotation on a string schema: a pack field or `$defs` entry may
// share the name.
const withoutSurfaceNameMarks = (schema: JsonSchema): JsonSchema =>
  JSON.parse(JSON.stringify(schema), (_key, value: unknown) => {
    if (isSurfaceNameMarked(value)) {
      const { [SURFACE_NAME_SCHEMA_KEY]: _mark, ...rest } = value;
      return rest;
    }
    return value;
  }) as JsonSchema;

/** Whether `value` is the projection of an allowlist's item schema. */
export const isSurfaceNameMarked = (
  value: unknown
): value is Record<string, unknown> =>
  isJsonObject(value) &&
  value.type === 'string' &&
  value[SURFACE_NAME_SCHEMA_KEY] === true;

/** `output` is the shape a parse returns, which closes stripping objects. */
export const projectCompositionJsonSchema = (
  definitions: readonly AnyPrimitiveDefinition[],
  options: CompositionJsonSchemaOptions,
  io: 'input' | 'output'
): JsonSchema => {
  // Members, not `definition.schema`: a container's member is built by
  // `schemaFor`, and the registry is keyed on identity.
  const composed = resolveVocabulary(definitions);
  const { bodyNodeSchema, members } = composed;
  const compositionSchema = buildCompositionSchema({ bodyNodeSchema });

  // `metadata` replaces `z.toJSONSchema`'s default registry rather than
  // extending it, and `z.globalRegistry` is where every `.describe()` lives,
  // so ids are added to the global registry for the duration of this call
  // and the prior entries restored in `finally`. Only a schema's first
  // registration is recorded: a schema named twice (an `extraDefs` entry that
  // is also a member) must restore its original entry, not the first id.
  const previous = new Map<ZodType, unknown>();
  const registerId = (
    schema: ZodType,
    id: string,
    description?: string
  ): void => {
    if (!previous.has(schema)) {
      previous.set(schema, z.globalRegistry.get(schema));
    }
    const current = z.globalRegistry.get(schema);
    z.globalRegistry.add(schema, {
      ...current,
      id,
      ...(description === undefined ? {} : { description }),
    });
  };
  registerId(bodyNodeSchema, 'bodyNode');
  for (const extra of options.extraDefs ?? []) {
    registerId(extra.schema, extra.id);
  }
  // `schemaFor` returns a new schema, so the description is taken from the catalog.
  const described = new Map(
    definitions.map(({ type, catalog }) => [type, catalog.description])
  );
  for (const [type, schema] of members) {
    registerId(schema, type, described.get(type));
  }
  try {
    return {
      ...z.toJSONSchema(compositionSchema, {
        target: 'draft-2020-12',
        io,
        metadata: z.globalRegistry,
        reused: options.reused ?? 'ref',
        cycles: 'ref',
        unrepresentable: 'any',
      }),
      ...(options.$id ? { $id: options.$id } : {}),
      title: options.title ?? 'View',
      description:
        options.description ??
        'A compact view that may include registered primitives.',
    };
  } finally {
    for (const [schema, entry] of previous) {
      if (entry === undefined) {
        z.globalRegistry.remove(schema);
      } else {
        z.globalRegistry.add(schema, entry as never);
      }
    }
  }
};
