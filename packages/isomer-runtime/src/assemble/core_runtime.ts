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
  SURFACE_NAMES,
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
  createFrameResolver,
  type FrameMap,
  type FrameResolver,
} from './frames';
import {
  applyRendererOverrides,
  type RuntimeRendererOverrides,
} from './overrides';
import { resolveStyleAdapter } from './style_adapter';
import {
  isNodeSurface,
  type RegisteredSurfaces,
  type RuntimeSurfaceDefinition,
  type RuntimeSurfaceHost,
} from './surface_definition';

/**
 * Options for {@link createCoreIsomerRuntime}.
 *
 * `THostContext` is what the host passes to `viewRegistry.request` and a view's
 * `build` receives. `TRenderContext` is what a pack's `react` renderers
 * receive. `TTheme` is the palette every pack agrees on. `TSurfaces` is the
 * surface definitions the runtime adds, none unless named.
 */
export interface CoreIsomerRuntimeOptions<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
  TSurfaces extends readonly RuntimeSurfaceDefinition[] = readonly [],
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
  /**
   * Surfaces to add beyond the core four, each from an entry of its own:
   * `htmlSurface` from `@elastic/isomer-runtime/html` and `snapshotSurface`
   * from `@elastic/isomer-runtime/snapshot`. Each takes `surfaces[name]`, so a
   * runtime that registers neither still loads no `react-dom/server`.
   *
   * A surface Isomer does not ship registers here too: nodes render on it by
   * its `SurfaceDefinition` rules, and validation, `getCapabilities`, and
   * `rendererOverrides` know its name.
   */
  surfaces?: TSurfaces;
  /**
   * The documents the `snapshot` surface can draw, keyed by the name a render
   * asks for. Checked whether or not `snapshotSurface` is registered, so one
   * set of options builds a browser runtime and a server one; registering
   * `snapshotSurface` without them throws `EMPTY_FRAMES`.
   */
  frames?: FrameMap<TTheme>;
  /** Frame used when a render names none; defaults to the sole entry. */
  defaultFrame?: string;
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
 * {@link CoreRuntimeSurfaces} and any registered ones, and the authoring
 * material an agent is handed. `TRegistered` is the registered surfaces, by
 * name.
 */
export interface CoreIsomerRuntime<
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
  TRegistered extends object = Record<never, never>,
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
  /** One render surface per output format: the core four and each registered one. */
  readonly surfaces: CoreRuntimeSurfaces<TRenderContext> & TRegistered;
  /** Authoring material (schema, declarations, catalog, views) for this runtime; all but `views` is shared across calls. */
  getAuthoringContext(): RuntimeAuthoringContext;
  /** Reports the primitive types, surfaces, and formats this runtime supports. */
  getCapabilities(): HostCapabilities;
  /**
   * Validates a composition against this runtime's primitives: the input
   * budget, the schema, then the semantic passes. `composition` on the result
   * is the plain copy it checked, which every validating surface renders, and
   * is undefined when the budget or the schema refused the input.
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
  assertPacks(options.packs);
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
  /** What a {@link RuntimeSurfaceDefinition} builds from. */
  host: RuntimeSurfaceHost<TRenderContext>;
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

const BUILT_IN_SURFACES: ReadonlySet<string> = new Set(SURFACE_NAMES);

export const assembleCoreRuntime = <THostContext, TRenderContext, TTheme>(
  options: Omit<
    CoreIsomerRuntimeOptions<THostContext, TRenderContext, TTheme>,
    'surfaces'
  >,
  styleAdapter: RuntimeStyleAdapter<TRenderContext> | undefined,
  frameFor: FrameResolver | undefined,
  registered: readonly RuntimeSurfaceDefinition[] = []
): AssembledCoreRuntime<THostContext, TRenderContext, TTheme> => {
  const nodeSurfaces = registered.filter((definition) =>
    isNodeSurface(definition, BUILT_IN_SURFACES)
  );
  const packs = applyRendererOverrides(
    options.packs,
    options.rendererOverrides,
    nodeSurfaces.map(({ name }) => name)
  );
  const { definitions, enhancements, slackAssetTypes } = composePacks(packs);
  const dispatcher = createPrimitiveDispatcher<
    PrimitiveNode,
    RuntimePackTypes<TRenderContext>
  >(definitions, {
    label: 'runtime',
    isSlackAssetType: (type) => slackAssetTypes.has(type),
    surfaces: nodeSurfaces,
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
    surfaces: nodeSurfaces,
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
    options.authoring,
    nodeSurfaces.length === 0
      ? undefined
      : [...SURFACE_NAMES, ...nodeSurfaces.map(({ name }) => name)]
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
    host: {
      dispatcher,
      validate,
      styleAdapter,
      enhancements,
      defaultAriaLabel,
      frameFor,
    },
    finish: (runtimeSurfaces) => {
      const sources = {
        surfaces: Object.entries(runtimeSurfaces)
          .filter(([, surface]) => surface !== undefined)
          .map(([name]) => name),
        formats: options.formats ?? [],
        registered: nodeSurfaces,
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
 * nothing it loads reaches `react-dom/server`. A server adds them through
 * `surfaces`, from their own entries, and `runtime.surfaces` is typed with
 * what it registers.
 */
export const createCoreIsomerRuntime = <
  THostContext = unknown,
  TRenderContext = PrimitiveRenderContext,
  TTheme = never,
  const TSurfaces extends readonly RuntimeSurfaceDefinition[] = readonly [],
>(
  options: CoreIsomerRuntimeOptions<
    THostContext,
    TRenderContext,
    TTheme,
    TSurfaces
  >
): CoreIsomerRuntime<
  THostContext,
  TRenderContext,
  TTheme,
  RegisteredSurfaces<TSurfaces>
> => {
  const styleAdapter = resolveRuntimeStyling(options);
  const frameFor = createFrameResolver(options.frames, options.defaultFrame);
  const core = assembleCoreRuntime(
    options,
    styleAdapter,
    frameFor,
    options.surfaces
  );
  const registered = createRegisteredSurfaces(
    options.surfaces ?? [],
    core.surfaces,
    core.host
  ) as RegisteredSurfaces<TSurfaces>;
  return core.finish({ ...core.surfaces, ...registered });
};

/** Builds each definition's surface, refusing a name the runtime already has. */
const createRegisteredSurfaces = <TRenderContext>(
  definitions: readonly RuntimeSurfaceDefinition[],
  coreSurfaces: CoreRuntimeSurfaces<TRenderContext>,
  host: RuntimeSurfaceHost<TRenderContext>
): Record<string, unknown> => {
  const names = new Set(Object.keys(coreSurfaces));
  return Object.fromEntries(
    definitions.map((definition) => {
      const { name } = definition;
      if (names.has(name)) {
        throw new IsomerError(
          'DUPLICATE_SURFACE',
          `runtime: surface "${name}" is registered more than once`
        );
      }
      names.add(name);
      return [name, definition.create(host)];
    })
  );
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

const assertPacks = (packs: readonly AnyPrimitivePack[]): void => {
  if (packs.length === 0) {
    throw new IsomerError(
      'EMPTY_PACKS',
      'runtime: at least one primitive pack is required'
    );
  }
};
