/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type AnyPrimitiveDefinition,
  type AnyPrimitivePack,
  IsomerError,
  type PrimitiveCatalogEntry,
  type PrimitiveGroup,
} from '@elastic/isomer-sdk';
import {
  type AuthoringJsonSchemaOptions,
  authoringSchemaSubset,
  buildAuthoringJsonSchema,
  type HostCapabilities,
  type SurfaceSupport,
} from '@elastic/isomer-sdk/assembly';
import {
  authoringBodySchema,
  type AuthoringDeclarationsOptions,
  buildAuthoringDeclarations,
  describeProps,
  type PropDescriptor,
} from '@elastic/isomer-sdk/author';

import type { JsonSchema, RegisteredViewSummary } from '../registry';

export type { HostCapabilities, PropDescriptor, SurfaceSupport };

/** Options for the authoring material `getAuthoringContext` returns. */
export interface RuntimeAuthoringOptions
  extends
    Omit<AuthoringJsonSchemaOptions, 'surfaceNames'>,
    AuthoringDeclarationsOptions {}

/**
 * Everything a host hands an agent so it can answer a question with a view:
 * the composition contract, what it may compose from, and what it can request
 * by id.
 *
 * Both halves come from one call deliberately. An agent choosing between
 * "route to a registered view" and "compose from primitives" needs to see both
 * options at once.
 *
 * Every member but `views` is built once and shared by every call: copy before
 * changing it.
 */
export interface RuntimeAuthoringContext {
  /** Authoring JSON Schema for a `Composition` built from this runtime's primitives. */
  readonly schema: Readonly<JsonSchema>;
  /** The `body` of {@link RuntimeAuthoringContext.schema} on its own, for an editor that validates body nodes. */
  readonly bodySchema: Readonly<JsonSchema>;
  /**
   * `.d.ts` source for the registered primitives, as an ambient module: a `<Type>Node`
   * per primitive with its catalog text as JSDoc, and the `BodyNode` union. See
   * {@link RuntimeAuthoringOptions.jsx} for the JSX components.
   */
  readonly declarations: string;
  /** Catalog entries describing each available primitive, including one `example`. */
  readonly primitives: readonly PrimitiveCatalogEntry[];
  /** Every pack's primitive groups, in pack order, for an index catalog. */
  readonly groups: readonly PrimitiveGroup[];
  /**
   * Registered views an agent can request by id, with their input schemas.
   *
   * Read live rather than cached: a host may register views after building the
   * runtime, and an agent asking now should see what is registered now.
   */
  views: RegisteredViewSummary[];
  /**
   * The authoring JSON Schema restricted to `types`, e.g. for a registered
   * view's narrower input. Uncached, unlike {@link RuntimeAuthoringContext.schema}:
   * callers are expected to ask for a handful of subsets, not one per render.
   *
   * Throws `UNKNOWN_PRIMITIVE_TYPE` for a type this runtime does not register.
   */
  schemaFor(types: readonly string[]): JsonSchema;
  /**
   * The catalog entries of `types` and the `$defs` of {@link RuntimeAuthoringContext.schema}
   * they reach, for an agent that reads an index catalog and then looks up what it picks.
   *
   * Throws `UNKNOWN_PRIMITIVE_TYPE` for a type this runtime does not register.
   */
  describePrimitives(types: readonly string[]): PrimitiveDescriptions;
}

/** What {@link RuntimeAuthoringContext.describePrimitives} returns. */
export interface PrimitiveDescriptions {
  primitives: PrimitiveCatalogEntry[];
  /** `{ $defs }` only: the defs the types reach, keyed as in the full schema, with the body-node union stubbed. */
  schema: JsonSchema;
  /** Each requested type's properties, flattened from the full schema for a props table. */
  props: Readonly<Record<string, readonly PropDescriptor[]>>;
}

/**
 * Merges every composed pack's {@link PrimitivePack.authoring} into one
 * options object, with the runtime-level `authoring` option applied last so
 * it wins on conflict. Spares a host from hand-merging each pack's
 * `describe` before passing `authoring` itself.
 */
const mergePackAuthoring = (
  packs: readonly AnyPrimitivePack[],
  runtimeAuthoring: AuthoringJsonSchemaOptions
): AuthoringJsonSchemaOptions => {
  const describe: Record<string, string> = {};
  for (const pack of packs) {
    Object.assign(describe, pack.authoring?.describe);
  }
  return {
    ...runtimeAuthoring,
    describe: { ...describe, ...runtimeAuthoring.describe },
  };
};

/** The part of {@link RuntimeAuthoringContext} fixed for the runtime's lifetime. */
type CachedAuthoring = Pick<
  RuntimeAuthoringContext,
  'schema' | 'bodySchema' | 'declarations' | 'primitives' | 'groups'
>;

/**
 * Returns a factory that builds the authoring JSON Schema, declarations and
 * primitive catalog from `definitions` on its first call, reuses them on every
 * later call, and reads the view list fresh.
 *
 * Projecting a discriminated union to JSON Schema is expensive and fixed for
 * the runtime's lifetime, so it is cached, and a runtime that only renders
 * never pays for it. The registered-view list is cheap (each summary is
 * projected once at `register`) and changes as a host registers, so it is not.
 */
export const createRuntimeAuthoringContextFactory = (
  definitions: readonly AnyPrimitiveDefinition[],
  listViews: () => RegisteredViewSummary[],
  packs: readonly AnyPrimitivePack[],
  { jsx, moduleName, ...runtimeAuthoring }: RuntimeAuthoringOptions = {},
  surfaceNames?: readonly string[]
): (() => RuntimeAuthoringContext) => {
  const options = {
    ...mergePackAuthoring(packs, runtimeAuthoring),
    ...(surfaceNames === undefined ? {} : { surfaceNames }),
  };
  const definitionsByType = new Map(
    definitions.map((definition) => [definition.type, definition])
  );

  let cached: CachedAuthoring | undefined;
  const getCached = (): CachedAuthoring => {
    if (cached) {
      return cached;
    }
    const schema = buildAuthoringJsonSchema(definitions, options);
    cached = {
      schema,
      bodySchema: authoringBodySchema(schema),
      declarations: buildAuthoringDeclarations(schema, definitions, {
        ...(jsx === undefined ? {} : { jsx }),
        ...(moduleName === undefined ? {} : { moduleName }),
      }),
      primitives: definitions.map((definition) => definition.catalog),
      groups: packs.flatMap((pack) => pack.authoring?.groups ?? []),
    };
    return cached;
  };

  const assertKnown = (caller: string, types: readonly string[]): void => {
    const missing = types.filter((type) => !definitionsByType.has(type));
    if (missing.length > 0) {
      throw new IsomerError(
        'UNKNOWN_PRIMITIVE_TYPE',
        `getAuthoringContext.${caller}: unknown primitive type(s) ${missing
          .map((type) => `"${type}"`)
          .join(', ')}`
      );
    }
  };

  const schemaFor = (types: readonly string[]): JsonSchema => {
    assertKnown('schemaFor', types);
    const wanted = new Set(types);
    return buildAuthoringJsonSchema(
      definitions.filter((definition) => wanted.has(definition.type)),
      options
    );
  };

  const describePrimitives = (
    types: readonly string[]
  ): PrimitiveDescriptions => {
    assertKnown('describePrimitives', types);
    const wanted = [...new Set(types)];
    const { schema } = getCached();
    return {
      primitives: wanted.flatMap(
        (type) => definitionsByType.get(type)?.catalog ?? []
      ),
      schema: authoringSchemaSubset(schema, wanted),
      props: describeProps(schema, wanted),
    };
  };

  return () => ({
    ...getCached(),
    views: listViews(),
    schemaFor,
    describePrimitives,
  });
};
