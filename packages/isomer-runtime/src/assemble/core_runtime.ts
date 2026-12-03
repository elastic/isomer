/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type AnyPrimitiveDefinition,
  type AnyPrimitivePack,
  type CheckedValidationResult,
  composePacks,
  type Composition,
  createChildNodeWalker,
  createCompositionParser,
  createCompositionValidator,
  createPrimitiveDispatcher,
  describeCapabilities,
  type EnhancementDefinition,
  getCompositionSchemaForDefinitions,
  type InputBudget,
  IsomerError,
  MAX_INPUT_CHARACTERS,
  MAX_INPUT_DEPTH,
  MAX_INPUT_VALUES,
  type ParsedComposition,
  type PrimitiveDispatcher,
  type PrimitiveNode,
  type PrimitivePack,
  type PrimitiveRenderContext,
  type PrimitiveStyleCollector,
} from '@elastic/isomer-sdk';
import { readAuthoredSpec } from '@elastic/isomer-sdk/author';
import type { HTMLStyleAdapter } from '@elastic/isomer-sdk/html';
import type { ZodObject } from 'zod';

import type { RuntimePackTypes } from '../pack_types';
import {
  createViewRegistry,
  type RegisteredView,
  type ViewRegistry,
} from '../registry';
import {
  createMarkdownSurface,
  type MarkdownSurface,
} from '../surfaces/markdown';
import {
  createReactSurface,
  type ReactRenderDefaults,
  type ReactSurface,
} from '../surfaces/react';
import { createSlackSurface, type SlackSurface } from '../surfaces/slack';
import { createTextSurface, type TextSurface } from '../surfaces/text';

import {
  createRuntimeAuthoringContextFactory,
  type HostCapabilities,
  type RuntimeAuthoringContext,
  type RuntimeAuthoringOptions,
} from './authoring';
import {
  applyRendererOverrides,
  type RuntimeRendererOverrides,
} from './overrides';
import { resolveStyleAdapter } from './style_adapter';

/**
 * Options for {@link createCoreIsomerRuntime}.
 *
 * `THostContext` is what the host passes to `viewRegistry.request` and a view's
 * `build` receives. `TRenderContext` is what a pack's `react` renderers
 * receive. `TTheme` is the palette every pack agrees on.
 */
export interface CoreIsomerRuntimeOptions<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
> {
  /**
   * Primitive packs this runtime dispatches, validates, and renders.
   *
   * Purely additive: a pack is a vocabulary, so composing two of them composes
   * their node types and nothing else.
   */
  packs: readonly PrimitivePack<TTheme>[];
  /**
   * Formats the host ships beyond the runtime's own, reported by
   * `getCapabilities`: a rasterizer's, e.g. a takumi backend's `formats`.
   */
  formats?: readonly string[];
  /** Views to pre-register on the runtime's view registry. */
  views?: readonly RegisteredView<THostContext, unknown, PrimitiveNode>[];
  /** Per-primitive-type renderer replacements. */
  rendererOverrides?: RuntimeRendererOverrides;
  /**
   * The CSS and class-name strategy: the `react` surface's live context and,
   * on the full runtime, the `html` and `snapshot` stylesheets.
   *
   * Defaults to one Distillate adapter over every pack's `distillery`, or else
   * the one pack `styleAdapter`. Passing this replaces them, such as a no-op
   * when a CSS-bearing pack should emit no CSS.
   *
   * Required when a pack `styleAdapter` sits beside another pack's adapter or
   * distillery, and when any pack declares `collectStyles` and no pack
   * `styleAdapter` serves it: the Distillate adapter never runs the hook.
   */
  styleAdapter?: HTMLStyleAdapter<
    PrimitiveNode,
    PrimitiveStyleCollector,
    TRenderContext
  >;
  /**
   * Defaults for every `react` render, which a render's own options override:
   * `{ wrapper: true }` wraps each render in the `.isomer` root a styled pack's
   * stylesheet is scoped to, without passing `wrapper` on every call.
   */
  react?: ReactRenderDefaults;
  /**
   * Fallback `aria-label` for the `html` wrapper, and the `react` one when
   * `wrapper` is set, when the composition has neither `meta.ariaLabel` nor a
   * `title`. Defaults to `'View'`.
   */
  defaultAriaLabel?: string;
  /** Options for the authoring schema and declarations `getAuthoringContext` returns. */
  authoring?: RuntimeAuthoringOptions;
  /**
   * Limits `checkInputBudget` applies in `parse`, `validate`, view input, and
   * every surface but `react`, which does not validate. Each limit set here
   * replaces the packs' budget: per limit, the largest any pack declares, and
   * never less than the SDK's default.
   */
  inputBudget?: InputBudget;
}

/** The surfaces that load no `react-dom/server`; each exposes `render` and `renderNode`. */
export interface CoreRuntimeSurfaces<TRenderContext = PrimitiveRenderContext> {
  react: ReactSurface<TRenderContext>;
  text: TextSurface;
  markdown: MarkdownSurface;
  slack: SlackSurface;
}

/**
 * What {@link createCoreIsomerRuntime} returns: the composed packs, one
 * validator and parser over their inventory, a view registry, the
 * {@link CoreRuntimeSurfaces}, and the authoring material an agent is handed.
 */
export interface CoreIsomerRuntime<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
> {
  /**
   * The packs this runtime was built from, with renderer overrides applied.
   * `TTheme` defaults to `never` so a bare annotation accepts a runtime built
   * around any palette.
   */
  readonly packs: readonly PrimitivePack<TTheme>[];
  /** Every pack's definitions, flattened — the dispatcher's inventory. */
  readonly primitives: readonly AnyPrimitiveDefinition[];
  /** Every pack's enhancements, flattened — what `enhancements` render options resolve against. */
  readonly enhancements: readonly EnhancementDefinition[];
  /** Product-owned views, requested by id; the `views` option pre-registers. */
  readonly viewRegistry: ViewRegistry<THostContext, PrimitiveNode>;
  /** One render surface per output format. */
  readonly surfaces: CoreRuntimeSurfaces<TRenderContext>;
  /** Builds fresh authoring material (schema, declarations, catalog, views) for this runtime. */
  getAuthoringContext(): RuntimeAuthoringContext;
  /** Reports the primitive types, surfaces, and formats this runtime supports. */
  getCapabilities(): HostCapabilities;
  /**
   * Validates a composition against this runtime's primitives: the input
   * budget, the schema, then the semantic passes. `composition` on the result
   * is the plain copy it checked, which every validating surface renders.
   */
  validate(composition: Composition): CheckedValidationResult;
  /**
   * Parses an unknown value as a `Composition`: the input budget and the
   * schema, not the semantic passes `validate` runs.
   */
  parse(value: unknown): ParsedComposition;
  /**
   * This runtime's `Composition` schema — the same instance `validate`/`parse`
   * use internally, memoized per definitions-array identity.
   */
  getCompositionSchema(): ZodObject;
  /**
   * A shallow copy of `composition` whose `packVersions` names each pack its
   * body uses, at this runtime's version, or the one already recorded if
   * higher. Entries for packs the body does not use are kept as recorded.
   * Validate first: stamping does not check the body.
   */
  stampPackVersions<TNode extends PrimitiveNode>(
    composition: Composition<TNode>
  ): Composition<TNode>;
}

type RuntimeStyleAdapter<TRenderContext> = HTMLStyleAdapter<
  PrimitiveNode,
  PrimitiveStyleCollector,
  TRenderContext
>;

/** Resolves the style adapter and checks the packs, before anything else is built. */
export const resolveRuntimeStyling = <TRenderContext, TTheme>(
  options: Pick<
    CoreIsomerRuntimeOptions<unknown, TRenderContext, TTheme>,
    'packs' | 'styleAdapter'
  >
): RuntimeStyleAdapter<TRenderContext> | undefined => {
  const styleAdapter = resolveStyleAdapter(options.packs, options.styleAdapter);
  assertRuntimePacks(options.packs, styleAdapter);
  return styleAdapter;
};

/** The core runtime's parts, for a runtime that adds surfaces over the same dispatcher and validator. */
export interface AssembledCoreRuntime<THostContext, TRenderContext, TTheme> {
  dispatcher: PrimitiveDispatcher<
    PrimitiveNode,
    RuntimePackTypes<TRenderContext>
  >;
  validate: (composition: Composition) => CheckedValidationResult;
  enhancements: readonly EnhancementDefinition[];
  defaultAriaLabel: string;
  surfaces: CoreRuntimeSurfaces<TRenderContext>;
  /** The runtime over `surfaces`, whose present keys `getCapabilities` reports in order. */
  finish: <TSurfaces extends CoreRuntimeSurfaces<TRenderContext>>(
    surfaces: TSurfaces
  ) => Omit<
    CoreIsomerRuntime<THostContext, TRenderContext, TTheme>,
    'surfaces'
  > & {
    readonly surfaces: TSurfaces;
  };
}

export const assembleCoreRuntime = <THostContext, TRenderContext, TTheme>(
  options: CoreIsomerRuntimeOptions<THostContext, TRenderContext, TTheme>,
  styleAdapter: RuntimeStyleAdapter<TRenderContext> | undefined
): AssembledCoreRuntime<THostContext, TRenderContext, TTheme> => {
  const packs = applyRendererOverrides(
    options.packs,
    options.rendererOverrides
  );
  const { definitions, enhancements, slackAssetTypes } = composePacks(packs);
  const dispatcher = createPrimitiveDispatcher<
    PrimitiveNode,
    RuntimePackTypes<TRenderContext>
  >(definitions, {
    label: 'runtime',
    isSlackAssetType: (type) => slackAssetTypes.has(type),
  });
  // The packs' budget, with each limit the host sets taking its place.
  const budget = {
    inputBudget: {
      ...packsInputBudget(packs),
      ...Object.fromEntries(
        Object.entries(options.inputBudget ?? {}).filter(
          ([, value]) => value !== undefined
        )
      ),
    },
  };
  const packVersions = Object.fromEntries(
    packs.map(({ id, version = 1 }) => [id, version])
  );
  const validate = createCompositionValidator(definitions, {
    ...budget,
    packVersions,
  });
  const parse = createCompositionParser(definitions, budget);
  const typesIn = createNodeTypeCollector(definitions);
  const viewRegistry = createViewRegistry<THostContext, PrimitiveNode>(
    validate,
    budget
  );
  options.views?.forEach(viewRegistry.register);
  const getAuthoringContext = createRuntimeAuthoringContextFactory(
    definitions,
    viewRegistry.list,
    packs,
    options.authoring
  );
  const defaultAriaLabel = options.defaultAriaLabel ?? 'View';
  const surfaces: CoreRuntimeSurfaces<TRenderContext> = {
    react: createReactSurface(dispatcher, enhancements, defaultAriaLabel, {
      styleAdapter,
      defaults: options.react,
    }),
    text: createTextSurface(dispatcher, validate),
    markdown: createMarkdownSurface(dispatcher, validate),
    slack: createSlackSurface(dispatcher, validate),
  };

  return {
    dispatcher,
    validate,
    enhancements,
    defaultAriaLabel,
    surfaces,
    finish: (runtimeSurfaces) => {
      const sources = {
        surfaces: Object.entries(runtimeSurfaces)
          .filter(([, surface]) => surface !== undefined)
          .map(([name]) => name),
        formats: options.formats ?? [],
      };
      return {
        packs,
        primitives: definitions,
        enhancements,
        viewRegistry,
        surfaces: runtimeSurfaces,
        getAuthoringContext,
        getCapabilities: () => describeCapabilities(packs, sources),
        validate,
        parse,
        getCompositionSchema: () =>
          getCompositionSchemaForDefinitions(definitions),
        stampPackVersions: (composition) =>
          stampPackVersions(composition, packs, typesIn),
      };
    },
  };
};

/**
 * Builds a {@link CoreIsomerRuntime} from primitive packs: everything
 * `createIsomerRuntime` builds but the `html` and `snapshot` surfaces, so
 * nothing it loads reaches `react-dom/server`.
 */
export const createCoreIsomerRuntime = <
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
>(
  options: CoreIsomerRuntimeOptions<THostContext, TRenderContext, TTheme>
): CoreIsomerRuntime<THostContext, TRenderContext, TTheme> => {
  const core = assembleCoreRuntime(options, resolveRuntimeStyling(options));
  return core.finish(core.surfaces);
};

/** Each node in `nodes`, its walked children and its `fromNodeChildren` fields included. */
const createNodeTypeCollector = (
  definitions: readonly AnyPrimitiveDefinition[]
) => {
  const walk = createChildNodeWalker(definitions);
  const nodeFields = new Map(
    definitions.map(({ type, schema }) => [
      type,
      (readAuthoredSpec(schema).nodes ?? []).map(({ field }) => field),
    ])
  );
  return (nodes: readonly unknown[]): Set<string> => {
    const found = new Set<string>();
    const seen = new WeakSet<object>();
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== 'object' || seen.has(node)) {
        return;
      }
      seen.add(node);
      const { type } = node as { type?: unknown };
      if (typeof type !== 'string') {
        return;
      }
      found.add(type);
      walk(node).forEach(({ node: child }) => visit(child));
      for (const field of nodeFields.get(type) ?? []) {
        const value = (node as Record<string, unknown>)[field];
        (Array.isArray(value) ? value : [value]).forEach(visit);
      }
    };
    nodes.forEach(visit);
    return found;
  };
};

const stampPackVersions = <TNode extends PrimitiveNode>(
  composition: Composition<TNode>,
  packs: readonly Pick<AnyPrimitivePack, 'id' | 'version' | 'types'>[],
  typesIn: (nodes: readonly unknown[]) => Set<string>
): Composition<TNode> => {
  const used = typesIn(composition.body);
  const recorded = composition.packVersions ?? {};
  const packVersions = Object.create(null) as Record<string, number>;
  for (const [id, version] of Object.entries(recorded)) {
    packVersions[id] = version;
  }
  for (const { id, version = 1, types } of packs) {
    if ([...types].some((type) => used.has(type))) {
      const prior = Object.hasOwn(recorded, id) ? recorded[id] : undefined;
      packVersions[id] = Math.max(
        version,
        Number.isSafeInteger(prior) ? prior! : 0
      );
    }
  }
  return { ...composition, packVersions: { ...packVersions } };
};

/** Per limit, the largest of the SDK default and every pack's declared budget. */
const packsInputBudget = (
  packs: readonly Pick<AnyPrimitivePack, 'inputBudget'>[]
): Required<InputBudget> => {
  const largest = (limit: keyof InputBudget, fallback: number) =>
    Math.max(fallback, ...packs.map((pack) => pack.inputBudget?.[limit] ?? 0));
  return {
    depth: largest('depth', MAX_INPUT_DEPTH),
    values: largest('values', MAX_INPUT_VALUES),
    characters: largest('characters', MAX_INPUT_CHARACTERS),
  };
};

/**
 * The runtime-level rules `composePacks` does not own: a runtime needs at
 * least one pack, and a CSS-bearing pack needs an adapter from somewhere.
 */
const assertRuntimePacks = (
  packs: readonly AnyPrimitivePack[],
  styleAdapter: unknown
): void => {
  if (packs.length === 0) {
    throw new IsomerError(
      'EMPTY_PACKS',
      'runtime: at least one primitive pack is required'
    );
  }
  if (styleAdapter !== undefined) {
    return;
  }
  for (const pack of packs) {
    const collecting = pack.primitives.find(
      (definition) => definition.collectStyles !== undefined
    );
    if (collecting) {
      throw new IsomerError(
        'MISSING_STYLE_ADAPTER',
        `runtime: pack "${pack.id}" primitive "${collecting.type}" declares collectStyles but no styleAdapter was supplied`
      );
    }
  }
};
