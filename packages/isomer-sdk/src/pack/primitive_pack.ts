/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A primitive pack as a value: a vocabulary, and the optional surfaces every
// primitive in it implements. Additive: a runtime composes any number of packs,
// and nothing about a pack decides how a composition is framed.

import {
  assertSurfaceName,
  SURFACE_NAMES,
} from '../composition/body_node_base';
import { IsomerError } from '../composition/error';
import type { PrimitiveIcon } from '../define/primitive_icon';
import {
  type AnyPrimitiveDefinition,
  OPTIONAL_SURFACES,
  type OptionalSurface,
} from '../define/primitive_module';

import type { PackDistillery } from './distillery';
import type { EnhancementDefinition } from './enhancements';

/**
 * The authoring-schema material a pack author passes to {@link definePrimitivePack}.
 *
 * A subset of `AuthoringJsonSchemaOptions`: `$id`, `title`, `description`, and
 * `composition` describe the whole authoring schema a runtime builds, which is
 * a host decision, not a pack one. `pack/` does not import `validate/` for
 * this, so the shape is declared here rather than reused by reference.
 */
export interface PackAuthoringInput {
  /**
   * `$def` id to `description`, for the extra `$defs` this pack's primitives
   * share, such as `tone`. A primitive's own description is its
   * `catalog.description`; naming a primitive here throws `INVALID_PACK_AUTHORING`.
   */
  describe?: Readonly<Record<string, string>>;
  /**
   * The complete ordered list of this pack's group titles. Each primitive names
   * its own group in `catalog.group`. When omitted, titles follow first appearance.
   */
  groups?: readonly string[];
}

/** The authoring material a built {@link PrimitivePack} carries, with its groups derived from each primitive's `catalog.group`. */
export interface PackAuthoringOptions {
  /** See {@link PackAuthoringInput.describe}. */
  describe?: Readonly<Record<string, string>>;
  /** Headings an index catalog sorts this pack's primitives under, in order. A type in none is listed under {@link UNCATEGORIZED_GROUP_TITLE}. */
  groups?: readonly PrimitiveGroup[];
}

/** A titled set of primitive types, listed together in an index catalog. */
export interface PrimitiveGroup {
  title: string;
  types: readonly string[];
}

/** The index heading for primitives in no group. A pack cannot declare a group with this title. */
export const UNCATEGORIZED_GROUP_TITLE = 'Uncategorized';

/**
 * The HTML style-adapter hooks a pack may declare. Typed loosely here so `pack/` does not import `render/`.
 */
export type PackStyleAdapter = {
  /** See {@link PrimitivePackInput.styleCollector}. */
  styleCollector?: string;
  /** The hooks of `HTMLStyleAdapter` from `./html`, erased: a fresh collector per render, the context renderers receive, and the stylesheet the collector produced. */
  createCollector: (...args: never[]) => object;
  createRenderContext: (...args: never[]) => unknown;
  renderStyles: (...args: never[]) => string;
  /** The live React render context, as `HTMLStyleAdapter.createLiveRenderContext`. */
  createLiveRenderContext?: (...args: never[]) => unknown;
};

/**
 * Limits a pack asks the input budget to allow, by name: the same fields as
 * the validator's `InputBudget`, each a positive integer.
 */
export interface PackInputBudget {
  depth?: number;
  values?: number;
  characters?: number;
}

/** An {@link OptionalSurface}, or the name of a surface a runtime registers. */
type PackSurfaceName = OptionalSurface | (string & {});

/** What a pack author passes to {@link definePrimitivePack}. */
export interface PrimitivePackInput {
  /** Stable identifier, used in capability reports and error messages. */
  id: string;
  /**
   * The pack's schema version, a positive integer; defaults to `1`. Raise it
   * when a stored composition written against the previous version would no
   * longer mean the same thing.
   */
  version?: number;
  /**
   * The optional surfaces this pack's primitives implement: `slack`, or a
   * surface a runtime registers. Other built-in names are ignored; `native`
   * or a malformed name throws `INVALID_SURFACE_NAME`.
   *
   * Each stays optional per primitive: the dispatcher converts the mandatory
   * markdown to Block Kit, and a registered surface has its own `fallback`, so
   * declaring one reports an intent rather than imposing a requirement. Omit it
   * entirely for a pack that renders Slack through that fallback.
   */
  surfaces?: readonly PackSurfaceName[];
  /** This pack's vocabulary. Node types must be unique within it, or construction throws. */
  primitives: readonly AnyPrimitiveDefinition[];
  /**
   * Progressive enhancements this pack's primitives can apply, by id.
   *
   * Declared by the pack because an enhancement is a fact about its
   * vocabulary — a sortable table, a copyable code block — and a host
   * composing packs it did not write cannot be expected to know the ids.
   * The runtime flattens these across packs; duplicate ids are rejected.
   */
  enhancements?: readonly EnhancementDefinition[];
  /**
   * The Distillate distillery this pack's styles are authored in. A runtime
   * that omits `styleAdapter` styles every pack through one adapter over all
   * of its packs' distilleries.
   */
  distillery?: PackDistillery;
  /**
   * Default HTML style adapter for a pack styled without Distillate. A runtime
   * runs it only when no other pack declares a `styleAdapter` or a
   * `distillery`; pass `styleAdapter` on the runtime to choose otherwise.
   */
  styleAdapter?: PackStyleAdapter;
  /**
   * Names the collector shape this pack's `collectStyles` hooks mutate, so a
   * runtime can reject a pack paired with an adapter of a different tag.
   * Defaults to `styleAdapter.styleCollector`; a pack with neither opts out of
   * the check.
   */
  styleCollector?: string;
  /**
   * This pack's own contribution to the runtime's authoring JSON Schema.
   *
   * Merged across every composed pack, so a host does not hand-merge each
   * pack's `describe` into one options object itself. The
   * runtime-level `authoring` option is merged in last and wins on conflict.
   */
  authoring?: PackAuthoringInput;
  /**
   * The input budget this pack's compositions need, where it is larger than
   * the SDK's default: a chart pack whose nodes carry their data inline needs
   * more values than a pack of message blocks.
   *
   * A runtime takes, per limit, the largest any of its packs declares and
   * never less than the default, so the budget grows with the packs
   * registered. A host's own `inputBudget` overrides it. Each limit is a
   * positive integer.
   */
  inputBudget?: PackInputBudget;
}

/**
 * A pack as the runtime sees it.
 *
 * `TTheme` is the palette this pack's `react` renderers read as `env.theme`
 * when drawn through the `snapshot` surface — a *lower bound* on whatever theme
 * the runtime holding it supplies. It is carried by
 * {@link PrimitivePack.__theme} rather than by any real field, because
 * `primitives` is erased to `AnyPrimitiveDefinition[]` and a heterogeneous
 * inventory has no single node type to be generic over.
 *
 * The bound is declared, not derived: nothing checks it against what the
 * renderers actually read. State it at the definition as
 * `definePrimitivePack<T>(input)`.
 * Bare `PrimitivePack` requires nothing and fits any runtime; a slot that must
 * hold packs of every palette is typed {@link AnyPrimitivePack}.
 */
export interface PrimitivePack<TTheme = unknown> {
  /** Unique among the packs a runtime composes, and used in error messages. */
  readonly id: string;
  /** See {@link PrimitivePackInput.version}. Always set by {@link definePrimitivePack}; absent reads `1`. */
  readonly version?: number;
  /** See {@link PrimitivePackInput.surfaces}. */
  readonly surfaces: readonly PackSurfaceName[];
  /** See {@link PrimitivePackInput.primitives}. */
  readonly primitives: readonly AnyPrimitiveDefinition[];
  /** Node types this pack owns, for duplicate detection across packs. */
  readonly types: ReadonlySet<string>;
  /**
   * Each primitive's `icon` by type, for the primitives that declare one, so a host listing them need not walk `primitives`.
   *
   * A frozen null-prototype dictionary: an absent type reads `undefined`, even `constructor`. Absent on a pack built by an SDK that predates icons; {@link iconsByType} derives it from `primitives`.
   */
  readonly icons?: Readonly<Record<string, PrimitiveIcon>>;
  /** See {@link PrimitivePackInput.enhancements}. */
  readonly enhancements: readonly EnhancementDefinition[];
  /**
   * The types whose definitions set `slackAsset`: self-contained pictures a
   * channel that cannot draw them inline uploads as an image. Collected here so
   * a host composing packs it did not write need not walk `primitives`.
   */
  readonly slackAssetTypes: ReadonlySet<string>;
  /** See {@link PrimitivePackInput.distillery}. */
  readonly distillery?: PackDistillery;
  /** See {@link PrimitivePackInput.styleAdapter}. */
  readonly styleAdapter?: PackStyleAdapter;
  /** See {@link PrimitivePackInput.styleCollector}. */
  readonly styleCollector?: string;
  /** See {@link PrimitivePackInput.authoring}; `groups` is built from each primitive's `catalog.group`, in the order `authoring.groups` fixes. */
  readonly authoring?: PackAuthoringOptions;
  /** The input budget the pack declares; see {@link PrimitivePackInput.inputBudget}. */
  readonly inputBudget?: Readonly<PackInputBudget>;
  /**
   * Phantom: never present at runtime, never read.
   *
   * A property rather than a method so `strictFunctionTypes` checks it
   * contravariantly. A method signature is bivariant, which would let a pack
   * needing richer tokens sit in a slot supplying fewer and then read a field
   * nothing supplies — the exact failure this marker exists to prevent.
   */
  readonly __theme?: (theme: TTheme) => void;
}

/**
 * A pack of any palette, for storage positions: `never` is assignable to every
 * requirement, so a slot typed this way holds every pack.
 */
export type AnyPrimitivePack = PrimitivePack<never>;

/**
 * Builds a {@link PrimitivePack}.
 *
 * `TTheme` is the palette a frame must supply for this pack's nodes to be drawn
 * on the `snapshot` surface: `definePrimitivePack<CoreTokens>(input)`. Omitted, it is
 * `unknown`, which requires nothing.
 */
export const definePrimitivePack = <TTheme = unknown>(
  input: PrimitivePackInput
): PrimitivePack<TTheme> => {
  if (input.primitives.length === 0) {
    throw new IsomerError(
      'EMPTY_PACK',
      `primitive pack "${input.id}": at least one primitive is required`
    );
  }
  assertUniquePrimitiveTypes(input.id, input.primitives);
  assertUniqueEnhancementIds(input.id, input.enhancements ?? []);
  const types = new Set(input.primitives.map((definition) => definition.type));
  const groups = packGroups(
    input.id,
    input.primitives,
    input.authoring?.groups
  );
  assertDescribesNoPrimitive(input.id, input.authoring?.describe ?? {}, types);
  assertValidInputBudget(input.id, input.inputBudget);
  const version = input.version ?? 1;
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new IsomerError(
      'INVALID_PACK_VERSION',
      `primitive pack "${input.id}": version must be a positive integer, got ${String(input.version)}`
    );
  }
  const styleCollector =
    input.styleCollector ?? input.styleAdapter?.styleCollector;

  return {
    id: input.id,
    version,
    surfaces: packSurfaces(input.id, input.surfaces ?? []),
    primitives: input.primitives,
    types,
    icons: iconsByType(input.primitives),
    enhancements: input.enhancements ?? [],
    slackAssetTypes: new Set(
      input.primitives
        .filter(({ slackAsset }) => slackAsset === true)
        .map(({ type }) => type)
    ),
    ...(input.distillery !== undefined ? { distillery: input.distillery } : {}),
    ...(input.styleAdapter !== undefined
      ? { styleAdapter: input.styleAdapter }
      : {}),
    ...(styleCollector !== undefined ? { styleCollector } : {}),
    ...packAuthoring(input.authoring?.describe, groups),
    ...(input.inputBudget !== undefined
      ? { inputBudget: Object.freeze({ ...input.inputBudget }) }
      : {}),
  };
};

// Every primitive renders these already, so listing one declares nothing.
const IMPLIED: ReadonlySet<string> = new Set(
  [...SURFACE_NAMES, 'html'].filter(
    (name) => !(OPTIONAL_SURFACES as readonly string[]).includes(name)
  )
);

/** `surfaces` without the built-in names every primitive renders; throws `INVALID_SURFACE_NAME` on a malformed name or `native`. */
const packSurfaces = (
  id: string,
  surfaces: readonly PackSurfaceName[]
): PackSurfaceName[] =>
  surfaces.filter((name) => {
    assertSurfaceName(name, `primitive pack "${id}": `);
    return !IMPLIED.has(name);
  });

/** Throws unless every limit `budget` sets is a positive integer. */
const assertValidInputBudget = (
  id: string,
  budget: PackInputBudget | undefined
): void => {
  for (const [limit, value] of Object.entries(budget ?? {})) {
    if (
      value !== undefined &&
      (!Number.isSafeInteger(value) || (value as number) <= 0)
    ) {
      throw new IsomerError(
        'INVALID_INPUT_BUDGET',
        `primitive pack "${id}": inputBudget.${limit} must be a positive integer, got ${String(value)}`
      );
    }
  }
};

/** Each definition's `icon` by type, null-prototype so a type such as `__proto__` is an ordinary key. */
export const iconsByType = (
  primitives: readonly AnyPrimitiveDefinition[]
): Readonly<Record<string, PrimitiveIcon>> => {
  const icons = Object.create(null) as Record<string, PrimitiveIcon>;
  for (const { type, icon } of primitives) {
    if (icon !== undefined) {
      icons[type] = icon;
    }
  }
  return Object.freeze(icons);
};

/** Throws if `primitives` repeats a type. */
const assertUniquePrimitiveTypes = (
  id: string,
  primitives: readonly AnyPrimitiveDefinition[]
): void => {
  const seen = new Set<string>();
  for (const { type } of primitives) {
    if (seen.has(type)) {
      throw new IsomerError(
        'DUPLICATE_PRIMITIVE_TYPE',
        `primitive pack "${id}": primitive type "${type}" registered twice`
      );
    }
    seen.add(type);
  }
};

/** The built pack's `authoring`, absent when the pack describes nothing and groups nothing. */
const packAuthoring = (
  describe: Readonly<Record<string, string>> | undefined,
  groups: readonly PrimitiveGroup[]
): { authoring?: PackAuthoringOptions } => {
  if (describe === undefined && groups.length === 0) {
    return {};
  }
  return {
    authoring: {
      ...(describe !== undefined ? { describe } : {}),
      ...(groups.length > 0 ? { groups } : {}),
    },
  };
};

/**
 * Each `catalog.group` as a {@link PrimitiveGroup}, its types in `primitives`
 * order. Titles follow `order` when supplied, or first appearance otherwise.
 * Throws on a reserved title, or an `order` that differs from declared titles.
 */
const packGroups = (
  id: string,
  primitives: readonly AnyPrimitiveDefinition[],
  order: readonly string[] | undefined
): PrimitiveGroup[] => {
  const members = new Map<string, string[]>();
  for (const title of order ?? []) {
    assertGroupTitle(id, title);
    if (members.has(title)) {
      throw new IsomerError(
        'INVALID_PACK_GROUPS',
        `primitive pack "${id}": authoring.groups lists "${title}" twice`
      );
    }
    members.set(title, []);
  }
  for (const { type, catalog } of primitives) {
    if (catalog.group === undefined) {
      continue;
    }
    assertGroupTitle(id, catalog.group);
    if (order !== undefined && !members.has(catalog.group)) {
      throw new IsomerError(
        'INVALID_PACK_GROUPS',
        `primitive pack "${id}": primitive "${type}" has catalog.group "${catalog.group}", which authoring.groups does not list`
      );
    }
    const types = members.get(catalog.group) ?? [];
    types.push(type);
    members.set(catalog.group, types);
  }
  for (const [title, types] of members) {
    if (types.length === 0) {
      throw new IsomerError(
        'INVALID_PACK_GROUPS',
        `primitive pack "${id}": authoring.groups lists "${title}", which no primitive's catalog.group names`
      );
    }
  }
  return [...members].map(([title, types]) => ({ title, types }));
};

/** Throws on a group title reserved for primitives in no group. */
const assertGroupTitle = (id: string, title: string): void => {
  if (title === UNCATEGORIZED_GROUP_TITLE) {
    throw new IsomerError(
      'INVALID_PACK_GROUPS',
      `primitive pack "${id}": group title "${title}" is reserved for primitives in no group`
    );
  }
};

/** Throws if `describe` names one of the pack's primitives, whose description is its `catalog.description`. */
const assertDescribesNoPrimitive = (
  id: string,
  describe: Readonly<Record<string, string>>,
  types: ReadonlySet<string>
): void => {
  for (const key of Object.keys(describe)) {
    if (types.has(key)) {
      throw new IsomerError(
        'INVALID_PACK_AUTHORING',
        `primitive pack "${id}": authoring.describe names primitive type "${key}"; set its catalog.description instead`
      );
    }
  }
};

/** Throws if this pack registers the same enhancement id twice. */
const assertUniqueEnhancementIds = (
  id: string,
  enhancements: readonly EnhancementDefinition[]
): void => {
  const seen = new Set<string>();
  for (const definition of enhancements) {
    if (seen.has(definition.id)) {
      throw new IsomerError(
        'DUPLICATE_ENHANCEMENT',
        `primitive pack "${id}": enhancement "${definition.id}" registered twice`
      );
    }
    seen.add(definition.id);
  }
};
