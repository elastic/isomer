/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import {
  z,
  type ZodLiteral,
  type ZodObject,
  type ZodOptional,
  type ZodReadonly,
  type ZodType,
} from 'zod';

import type { ActionEventRef } from '../composition/action_event';
import {
  type AnySurfaceName,
  type ChildNodeRef,
  SURFACE_NAME_PATTERN,
  type SurfaceName,
} from '../composition/body_node_base';
import { ISOMER_ERROR_CODES, IsomerError } from '../composition/error';
import type { PrimitiveNode } from '../composition/node';
import type { ValidationError } from '../composition/validation_error';

import type { MarkdownContent } from './markdown_content';
import type { PrimitiveExample } from './primitive_example';
import type { PrimitiveIcon } from './primitive_icon';
import type { SlackAssetCollector } from './slack_assets';
import type { SlackBlock } from './slack_blocks';
import { requiredString } from './zod_helpers';
import {
  prependZodObjectFields,
  unwrapZod,
  unwrapZodOnce,
  zodDefType,
  zodLiteralValues,
  zodObjectHasCatchall,
} from './zod_introspect';

export type { PrimitiveNode };

/**
 * A primitive's entry in the catalog the authoring prompt is built from.
 *
 * Written for the model rather than for a developer: `useWhen` and `avoidWhen`
 * are what steer it away from reaching for the wrong primitive. `name` is the
 * one host-facing field, and the prompt never prints it.
 */
export interface PrimitiveCatalogEntry {
  type: string;
  /** Short name a host shows for the primitive, e.g. `Stat group`. Absent means the host derives one from `type`. */
  name?: string;
  /**
   * Description of this primitive's `$def` in the authoring JSON Schema.
   *
   * `z.toJSONSchema` drops refinements, so a cross-field rule is restated here.
   * {@link definePrimitive} copies `schema.description` when this is omitted.
   */
  description?: string;
  /** One line on what the primitive is for, in the model's voice. */
  purpose: string;
  /** Situations that call for this primitive. Phrase each as a user intent, not a shape. */
  useWhen: string[];
  /** Situations that look like a fit but are not, naming the primitive to reach for instead. */
  avoidWhen: string[];
  /** A node literal the authoring prompt inlines under this primitive. */
  example: unknown;
}

/** A style a renderer asks for by name, resolved to a class by the host's adapter. */
export interface StyleHandle {
  /** Stable lookup key. The adapter's map is keyed on this. */
  key: string;
  /** Debug-facing label, which an adapter may fold into a generated class name. */
  readableName: string;
}

/** Dotted path into a pack's theme tokens, e.g. `colors.text.subdued`. */
export type ThemeTokenPath = string;

/**
 * The sdk's own render context, and {@link DefaultPackTypes.context}.
 *
 * A pack with real theme tokens or a richer style-handle type declares its
 * own context in its {@link PackTypes}; {@link StyledRenderContext} is the
 * sdk's own extension. The bag is what lets a pack narrow without
 * re-declaring everything that mentions a context.
 */
export interface PrimitiveRenderContext {
  /**
   * The progressive enhancements this render may assume, by id. A set rather
   * than a field per feature so adding an enhancement costs no plumbing:
   * containers forward the whole context, and a renderer asks
   * `context.enhancements?.has('tableSort')`.
   *
   * Empty or absent is the baseline every host can render, so a renderer must
   * still answer the question on its own. See `docs/rendering.md`.
   */
  enhancements?: ReadonlySet<string>;
  /** Turns on `nodeAnchor` outside an HTML surface render, on the React and `snapshot` surfaces; inside one, the surface decides. */
  anchors?: boolean;
  /** Raises an interaction for the host to route. Absent means render non-interactively. */
  onEvent?: (event: ActionEventRef) => void;
}

/**
 * The render-context argument, optional only when omitting it is sound.
 *
 * The sdk's own {@link PrimitiveRenderContext} has no required field, so `{}`
 * is a complete value and a caller may leave it out. A pack that narrows the
 * context with a required member makes the argument mandatory.
 */
export type ReactContextArg<TContext> =
  Record<string, never> extends TContext
    ? [context?: TContext]
    : [context: TContext];

/**
 * {@link PrimitiveRenderContext} plus the CSS-in-JS hooks an HTML style adapter
 * supplies. A pack that styles differently uses its own `TContext` instead.
 *
 * `THandle` is the styling engine's handle, such as Distillate's, so an
 * adapter implementing `resolveClassName` receives what renderers pass
 * without a cast.
 */
export interface StyledRenderContext<
  THandle extends StyleHandle = StyleHandle,
> extends PrimitiveRenderContext {
  /**
   * Resolves handles to a `className`. Absent means the host supplies no styling.
   *
   * Bivariant in its handles, so a context typed by an engine's handle still
   * fits where the default context is expected, such as a host hook.
   */
  resolveClassName?: {
    bivarianceHack(...handles: THandle[]): string;
  }['bivarianceHack'];
  /** Resolves a theme token to a CSS variable reference. Absent means inline the literal value. */
  cssVarRef?: (path: ThemeTokenPath) => `var(--${string})`;
}

/** Passed to a primitive's style collector so it can vary CSS by layout mode. */
export interface PrimitiveStyleCollectionContext {
  /** The render fills its container rather than sitting at a fixed width. */
  fluid?: boolean;
}

/** A pack's collected styles, opaque to the SDK. */
export type PrimitiveStyleCollector = object;

/**
 * The types a pack binds once and writes every primitive against: the palette
 * its frames supply, the context its `react` renderers receive, the collector
 * its `collectStyles` hooks mutate, and the Slack payload and collector types.
 *
 * Extend {@link DefaultPackTypes} and narrow only what the pack needs:
 *
 * ```ts
 * interface SlidesPackTypes extends DefaultPackTypes {
 *   theme: SlideTheme;
 *   context: SlideRenderContext;
 * }
 * ```
 */
export interface PackTypes {
  theme: unknown;
  context: unknown;
  collector: PrimitiveStyleCollector;
  slackBlock: unknown;
  slackCollector: unknown;
}

/** {@link PackTypes} as the sdk itself binds them, and the default everywhere. */
export interface DefaultPackTypes extends PackTypes {
  theme: unknown;
  context: PrimitiveRenderContext;
  collector: PrimitiveStyleCollector;
  slackBlock: SlackBlock;
  slackCollector: SlackAssetCollector;
}

/**
 * Renderer signatures for surfaces a runtime registers, empty until a package
 * that defines a surface augments it:
 *
 * ```ts
 * declare module '@elastic/isomer-sdk' {
 *   interface SurfaceExtensions<T extends PackTypes> {
 *     terminal: { env: { scope: RenderScope<T>; columns: number }; output: string };
 *   }
 * }
 * ```
 *
 * Each key becomes an optional `renderers` entry on every primitive and a typed
 * `scope.renderOn` target. The augmentation ships with the surface, so only
 * code that imports it sees the entry.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-empty-object-type
export interface SurfaceExtensions<T extends PackTypes> {}

/** A surface {@link SurfaceExtensions} types, by name. */
export type ExtensionSurfaceName = Extract<
  keyof SurfaceExtensions<PackTypes>,
  string
>;

/**
 * Each surface's renderer signature: the env bag it receives beyond the node,
 * and what it returns. A bag is additive: a new extra on a surface is not an
 * arity break. Includes every {@link SurfaceExtensions} entry.
 */
export interface SurfaceMap<
  T extends PackTypes = DefaultPackTypes,
> extends SurfaceExtensions<T> {
  react: {
    env: {
      context: T['context'];
      scope: RenderScope<T>;
      /**
       * The frame's resolved palette, inherited by descendants on `snapshot`.
       * Bare `react`/`html` renders leave it absent; browser colors follow CSS.
       */
      theme?: T['theme'];
    };
    output: ReactNode;
  };
  /**
   * Identical to `react`, and served by the same renderer: an image backend
   * lays out the pack's DOM tree and stylesheet rather than a second tree
   * authored for it. The surface stays separate so a node can be hidden from
   * snapshots alone, and so a {@link Frame} has something to draw inside.
   */
  snapshot: SurfaceMap<T>['react'];
  text: {
    env: {
      scope: RenderScope<T>;
    };
    output: string;
  };
  /** Content built with `md`, escaped where it lands; authored Markdown source goes through `md.authored`. */
  markdown: {
    env: {
      /** The host's absolute `http(s)` base for links a renderer builds itself, such as a route in the host's app; Markdown keeps a relative href as written. `scope` already carries it to children. */
      baseUrl?: string;
      scope: RenderScope<T>;
    };
    output: MarkdownContent;
  };
  /**
   * Returns one payload or several, so a primitive need not wrap a single
   * payload in an array.
   */
  slack: {
    env: {
      collector?: T['slackCollector'];
      /** The host's absolute `http(s)` base for relative links; pass it to `slackLinkUrl` and `link`. `scope` already carries it to children. */
      baseUrl?: string;
      /** What stands in for a native block, such as a chart Slack draws, where Slack refuses it; the dispatcher applies it to what the renderer returns. `scope` already carries it to children. */
      nativeFallback?: 'table' | 'summary' | 'none';
      scope: RenderScope<T>;
    };
    output: T['slackBlock'] | readonly T['slackBlock'][];
  };
}

/**
 * A surface's {@link SurfaceMap} entry, or for a registered surface no
 * {@link SurfaceExtensions} entry types, an open env bag and `unknown` output.
 */
export type SurfaceEntry<
  T extends PackTypes,
  S extends AnySurfaceName,
> = S extends keyof SurfaceMap<T>
  ? SurfaceMap<T>[S]
  : {
      env: { scope: RenderScope<T> } & Readonly<Record<string, unknown>>;
      output: unknown;
    };

/**
 * The dispatcher a renderer is given so a container can recurse into a child
 * owned by another pack, passed as `scope` on every renderer's env bag.
 * Erased to {@link PrimitiveNode} by default: a heterogeneous inventory has no
 * single node type to name.
 */
export interface RenderScope<
  T extends PackTypes = DefaultPackTypes,
  TNode extends PrimitiveNode = PrimitiveNode,
> {
  /** Every primitive this dispatcher can reach, across all composed packs. */
  readonly definitions: readonly AnyPrimitiveDefinition[];
  /** Throws for an unknown node type; a missing primitive is a bug, not a degradation. */
  getDefinition(node: TNode): AnyPrimitiveDefinition;
  /**
   * `undefined` when the node is hidden from `surface`, `sanitize` drops it, or
   * neither its primitive nor a registered surface's renderers or `fallback`
   * draw it on `surface`.
   */
  renderOn<S extends AnySurfaceName>(
    surface: S,
    node: TNode,
    extras: Omit<SurfaceEntry<T, S>['env'], 'scope'>
  ): SurfaceEntry<T, S>['output'] | undefined;
  /**
   * The node's `react` renderer, or `undefined` when it is hidden or has none.
   * Inside a `snapshot` render, keeps snapshot visibility and the frame
   * palette. `context` may be omitted only when `{}` is a complete context for
   * the pack.
   */
  renderReact(
    node: TNode,
    ...context: ReactContextArg<T['context']>
  ): ReactNode;
  /** Mutates `styles` with this node's contribution. */
  collectStyles(
    node: TNode,
    styles: T['collector'],
    context: PrimitiveStyleCollectionContext
  ): void;
  /** `''` when the node is hidden from `text` or its primitive declares no `text` renderer. */
  renderText(node: TNode): string;
  /** The node's content serialized as GFM. */
  renderMarkdown(node: TNode): string;
  /** A child as content, for a container building with `md`; empty when the node is hidden from `markdown`. */
  renderMarkdownContent(node: TNode): MarkdownContent;
  /**
   * Empty when the node is hidden from `slack`, `sanitize` drops it, or its
   * renderer returns nothing. A node with no `slack` renderer degrades through
   * its markdown.
   */
  renderSlack(
    node: TNode,
    collector?: T['slackCollector']
  ): readonly T['slackBlock'][];
  /** `0` when the node is hidden from `snapshot` or its primitive declares no `metrics.snapshotHeight`. */
  estimateSnapshotHeight(node: TNode, options?: SnapshotHeightOptions): number;
  /**
   * Appends schema failures under `path` to `errors`, each naming `node`'s
   * type, and an unknown key on `node` listing the fields it declares.
   */
  validate(node: TNode, path: string, errors: ValidationError[]): void;
}

/** One surface's renderer for one node type, per {@link SurfaceMap}. */
export type Renderer<
  TNode extends PrimitiveNode,
  S extends keyof SurfaceMap<T>,
  T extends PackTypes = DefaultPackTypes,
> = (node: TNode, env: SurfaceMap<T>[S]['env']) => SurfaceMap<T>[S]['output'];

/**
 * The surface a pack may declare beyond the mandatory three.
 *
 * Only `slack`, and even that stays optional per primitive: the dispatcher
 * converts the mandatory markdown to Block Kit, so a missing Slack renderer
 * degrades rather than disappearing. `snapshot` is not here because no primitive
 * implements it — the surface reuses `react`.
 */
export const OPTIONAL_SURFACES = [
  'slack',
] as const satisfies readonly SurfaceName[];

/** One of the {@link OPTIONAL_SURFACES}. */
export type OptionalSurface = (typeof OPTIONAL_SURFACES)[number];

// A method signature, so the node parameter is checked bivariantly: that is
// what lets a pack narrow the collector's node type.
type MethodRenderer<
  TNode extends PrimitiveNode,
  S extends keyof SurfaceMap<T>,
  T extends PackTypes,
> = {
  render(node: TNode, env: SurfaceMap<T>[S]['env']): SurfaceMap<T>[S]['output'];
}['render'];

/**
 * One renderer per surface a primitive implements.
 *
 * `react`, `text`, and `markdown` are always required: those three are what
 * make "every composition degrades" true. `react` serves the `snapshot` surface
 * too, so targeting images costs a primitive nothing. Each
 * {@link SurfaceExtensions} entry is optional, like `slack`.
 */
export type Renderers<
  TNode extends PrimitiveNode,
  T extends PackTypes = DefaultPackTypes,
> = {
  [S in Exclude<SurfaceName, OptionalSurface | 'snapshot'>]: MethodRenderer<
    TNode,
    S,
    T
  >;
} & { [S in OptionalSurface]?: MethodRenderer<TNode, S, T> } & {
  [S in ExtensionSurfaceName]?: MethodRenderer<TNode, S, T>;
};

/**
 * Measurements a frame can ask of a node before drawing it.
 *
 * `snapshotHeight` is optional. The height estimate is `0` when it is missing, so
 * a frame that sums node heights sizes short.
 */
export interface PrimitiveMetrics<TNode extends PrimitiveNode> {
  /** The node's drawn height in pixels at `options.width`, or at the width it draws at when told none. */
  snapshotHeight?: (node: TNode, options?: SnapshotHeightOptions) => number;
}

/** What a height estimate is told about where the node draws. */
export interface SnapshotHeightOptions {
  /** The width the node is laid out in, in pixels, as `layoutWidthOf` reads it when the node draws. */
  width?: number;
  /** The frame's resolved theme the node draws in, as its `react` renderer receives it. */
  theme?: unknown;
}

/**
 * Every primitive's schema is an object schema, because {@link definePrimitive}
 * extends it with `id` and `surfaces` and the composition builds a
 * `z.discriminatedUnion('type', …)` over them. Typed as `ZodObject` rather
 * than `ZodType<unknown>` so a union or intersection schema is a compile
 * error at the definition, not a runtime failure at the first `.extend()`.
 * Zod 4 types `z.object().superRefine(…)` as a `ZodObject` and preserves the
 * refinement through `.extend()`, so top-level refinements are unaffected.
 */
export type PrimitiveSchema = ZodObject;

/**
 * The child-ref shape a primitive definition's own `children` returns.
 *
 * {@link ChildNodeRef} stays erased (`node: unknown`) because
 * `createChildNodeWalker` mixes children from every primitive type in the
 * runtime into one map and cannot name a single node type for them. A single
 * definition has no such excuse: its `children` should not type-check
 * against `unknown` and let something that is not a {@link PrimitiveNode} —
 * `null`, for instance — silently disappear from every tree walk.
 */
export interface PrimitiveChildRef extends ChildNodeRef {
  node: PrimitiveNode;
}

/**
 * One primitive: its node type, schema, catalog entry, and a renderer per
 * surface. The unit of vocabulary, and what {@link definePrimitive} takes.
 *
 * `T` is the pack's {@link PackTypes}, bound once with
 * {@link definePrimitiveFor} so each primitive names only `TNode`.
 */
export interface PrimitiveDefinition<
  TNode extends PrimitiveNode,
  T extends PackTypes = DefaultPackTypes,
  TSchema extends PrimitiveSchema = PrimitiveSchema,
> {
  /** The node's discriminant, and the key this primitive occupies in an inventory. */
  type: TNode['type'];
  /** How the authoring prompt describes this primitive to the model. */
  catalog: PrimitiveCatalogEntry;
  /** Host-facing glyph, never shown to the model. Absent means the host supplies its own. */
  icon?: PrimitiveIcon;
  /**
   * Driven by the conformance harness, bare or named; read them with
   * `exampleNodes` or `primitiveExamples`. The catalog `example` is what the
   * prompt shows.
   */
  examples: readonly (TNode | PrimitiveExample<TNode>)[];
  /**
   * This primitive on its own. A container declares
   * {@link PrimitiveDefinition.schemaFor} as well, and uses
   * {@link unresolvedBodyNodeSchema} in the child slot here.
   */
  schema: TSchema;
  /**
   * A container's schema, bound to the body-node union of the composition it is
   * being built into.
   *
   * Declaring the shape and letting each composition supply its own union is
   * what lets one primitive appear in two runtimes with different inventories:
   * `z.lazy` memoizes per instance, and an instance built here belongs to
   * exactly one union.
   */
  schemaFor?: (bodyNodeSchema: ZodType<unknown>) => PrimitiveSchema;
  /** One function per surface; `react` serves `snapshot` as well. */
  renderers: Renderers<TNode, T>;
  /** Sizing a frame can ask for before drawing. Absent means it cannot be measured. */
  metrics?: PrimitiveMetrics<TNode>;
  /**
   * Render-time URL trust, the second of the two layers in `validate/url.ts`.
   *
   * Returning `null` drops the node. Applied even to an unvalidated node, so a
   * renderer invoked directly still cannot emit an unsafe URL.
   */
  sanitize?: (node: TNode) => TNode | null;
  /**
   * Nested nodes, for containers, in the order the `react` renderer draws
   * them; `findNodeElementPairs` relies on it. Absent means a leaf.
   */
  children?: (node: TNode) => readonly PrimitiveChildRef[];
  /**
   * True when this node produces surface output of its own, not only via
   * {@link PrimitiveDefinition.children}. A non-empty `children` result is
   * otherwise the complete source of rendered content, so a hybrid container
   * that still owns string fields returns true to keep rendering when every
   * nested node is hidden from the surface.
   */
  hasOwnContent?: (node: TNode) => boolean;
  /** Contributes this node's CSS by mutating `styles`, once per node per render. */
  collectStyles?: (
    node: TNode,
    env: { styles: T['collector']; context: PrimitiveStyleCollectionContext }
  ) => void;
}

/**
 * {@link PrimitiveDefinition} with every type parameter erased, and the form an
 * inventory is stored in.
 *
 * A heterogeneous pack has no single `TNode` to be generic over, so every
 * function over the node degrades to `unknown` here.
 */
export interface AnyPrimitiveDefinition extends Pick<
  PrimitiveDefinition<PrimitiveNode>,
  'type' | 'catalog' | 'icon' | 'examples' | 'schema' | 'schemaFor'
> {
  renderers: { [S in keyof Renderers<PrimitiveNode>]: unknown };
  metrics?: { [K in keyof PrimitiveMetrics<PrimitiveNode>]: unknown };
  sanitize?: unknown;
  children?: unknown;
  hasOwnContent?: unknown;
  collectStyles?: unknown;
}

/** The `id` every node may carry, unique within a composition. */
export const bodyNodeIdSchema = requiredString('must be a non-empty string');

/**
 * Marks the JSON Schema projected from an allowlist's item, so the authoring
 * projection lists surface names there and nowhere else; the projections
 * remove it.
 */
export const SURFACE_NAME_SCHEMA_KEY = 'x-isomer-surface-name';

/**
 * The `surfaces` allowlist on a node. Absent means every surface; empty is
 * rejected. Any identifier-shaped name is accepted, so a composition written for
 * a runtime that registers a surface validates on one that does not; the
 * validator warns about a name its runtime does not know.
 */
export const bodyNodeSurfacesSchema = z
  .array(
    z
      .string({ error: 'must be a surface name' })
      .regex(SURFACE_NAME_PATTERN, {
        error:
          'must be a surface name: a letter, then letters, digits, `_` or `-`',
      })
      .meta({ [SURFACE_NAME_SCHEMA_KEY]: true })
  )
  .min(1, { error: 'must contain at least one surface' });

/**
 * The child slot in a container's standalone {@link PrimitiveDefinition.schema},
 * where no body-node union is available.
 *
 * Deliberately permissive rather than `z.unknown()`: it still rejects a child
 * that is not a node at all, which is the error worth catching without an
 * inventory. Anything that depends on *which* types are legal — the validator,
 * the parser, the JSON Schema projection — goes through
 * {@link PrimitiveDefinition.schemaFor} and sees the real union.
 */
export const unresolvedBodyNodeSchema = z.looseObject({
  type: requiredString('must be a non-empty string'),
});

// `PrimitiveNode`'s fields as an object type rather than an interface, so a
// node fits a container's `unresolvedBodyNodeSchema` slot, whose index
// signature an interface never satisfies.
type PrimitiveNodeFields = { [K in keyof PrimitiveNode]: PrimitiveNode[K] };

/**
 * The node a primitive's `type` and `schema` describe: the schema's *input*,
 * because `validate` hands renderers the composition as written, never the
 * `parse` output.
 */
export type PrimitiveNodeOf<
  TType extends string,
  TSchema extends PrimitiveSchema,
> = PrimitiveNodeFields & { type: TType } & FieldsInput<z.input<TSchema>>;

// A string index signature in a schema's input is a catchall: zod types an
// empty closed object as `Record<string, never>` and a `.catchall(…)` as an
// index its declared fields and `type` conflict with, so neither admits a
// valid node. The declared fields stay; the catchall's values are left to
// validation.
type FieldsInput<TInput> = [string] extends [keyof TInput]
  ? {
      [K in keyof TInput as string extends K ? never : K]: TInput[K];
    } & ([TInput[string & keyof TInput]] extends [never]
      ? unknown
      : Record<string, unknown>)
  : TInput;

/** A node as an example states it: its `type` may be left out. */
export type PrimitiveExampleNodeInput<TNode extends PrimitiveNode> = {
  // Key remapping keeps declared fields beside an index signature, which
  // `Omit` would collapse into it.
  [K in keyof TNode as K extends 'type' ? never : K]: TNode[K];
} & { type?: TNode['type'] };

/** One entry of {@link PrimitiveInput.examples}: a node, or a named one. */
export type PrimitiveExampleInput<TNode extends PrimitiveNode> =
  | (PrimitiveExampleNodeInput<TNode> & {
      [K in Exclude<'name' | 'description' | 'node', keyof TNode>]?: never;
    })
  | (Omit<PrimitiveExample<TNode>, 'node'> & {
      node: PrimitiveExampleNodeInput<TNode>;
    } & {
      [
        K in Exclude<
          DeclaredKeys<TNode>,
          'type' | 'name' | 'description' | 'node'
        >
      ]?: never;
    });

// `T`'s declared keys, without a loose or catchall index signature.
type DeclaredKeys<T> = keyof {
  [
    K in keyof T as K extends string ? (string extends K ? never : K) : never
  ]: 0;
};

/**
 * {@link PrimitiveCatalogEntry} as a definition states it: `type` is the
 * primitive's, and `example` defaults to the first of `examples`.
 */
export type PrimitiveCatalogInput<TNode extends PrimitiveNode> = Omit<
  PrimitiveCatalogEntry,
  'type' | 'example'
> & {
  type?: TNode['type'];
  example?: PrimitiveExampleNodeInput<TNode>;
};

/** `TSchema` with `type` first, as {@link definePrimitive} builds it. */
export type TypedPrimitiveSchema<
  TType extends string,
  TSchema extends PrimitiveSchema,
> =
  TSchema extends ZodObject<infer Shape, infer Config>
    ? ZodObject<{ type: ZodLiteral<TType> } & Omit<Shape, 'type'>, Config>
    : PrimitiveSchema;

/**
 * A schema may leave `type` to the definition or declare the same literal,
 * optionally wrapped as `.partial()` or `.readonly()` leave it.
 */
type SchemaInput<
  TType extends string,
  TSchema extends PrimitiveSchema,
> = TSchema & {
  shape: {
    type?:
      | ZodLiteral<NoInfer<TType>>
      | ZodOptional<ZodLiteral<NoInfer<TType>>>
      | ZodReadonly<ZodLiteral<NoInfer<TType>>>;
  };
};

/**
 * What {@link definePrimitive} takes: `type` once, and a schema that the node
 * type, the examples, and the catalog entry are all derived from.
 *
 * Only `type` and `schema` infer the type parameters: a renderer or `sanitize`
 * written for a wider node, such as one shared across a pack's primitives,
 * is checked against the derived node instead of widening it.
 */
export type PrimitiveInput<
  TType extends string,
  TSchema extends PrimitiveSchema,
  T extends PackTypes = DefaultPackTypes,
> = {
  /** The discriminator, written here alone. Unique across every pack in a runtime. */
  type: TType;
  /**
   * The node's fields. `definePrimitive` adds `type: z.literal(type)` first;
   * a schema that declares `type` itself declares that same literal.
   */
  schema: SchemaInput<TType, TSchema>;
  /** `type` is derived; `example` defaults to the first of `examples`. */
  catalog: NoInfer<PrimitiveCatalogInput<PrimitiveNodeOf<TType, TSchema>>>;
  /** Typed by the schema. `type` may be left out, and must match when present. */
  examples: NoInfer<
    readonly PrimitiveExampleInput<PrimitiveNodeOf<TType, TSchema>>[]
  >;
} & NoInfer<
  Omit<
    PrimitiveDefinition<PrimitiveNodeOf<TType, TSchema>, T, TSchema>,
    'type' | 'schema' | 'catalog' | 'examples'
  >
>;

/** {@link definePrimitive}'s result for a {@link PrimitiveInput}. */
export type DefinedPrimitive<
  TType extends string,
  TSchema extends PrimitiveSchema,
  T extends PackTypes = DefaultPackTypes,
> = PrimitiveDefinition<
  PrimitiveNodeOf<TType, TSchema>,
  T,
  WithNodeFields<TypedPrimitiveSchema<TType, TSchema>>
>;

/**
 * {@link definePrimitive} bound to one pack's {@link PackTypes}.
 *
 * The second signature is the pre-0.8 shape, which takes `TNode` from the
 * examples and checks nothing against the schema. It is removed in 0.8.0.
 */
export interface DefinePrimitive<T extends PackTypes> {
  <const TType extends string, TSchema extends PrimitiveSchema>(
    definition: PrimitiveInput<TType, TSchema, T>
  ): DefinedPrimitive<TType, TSchema, T>;
  <
    TNode extends PrimitiveNode,
    TSchema extends PrimitiveSchema = PrimitiveSchema,
  >(
    definition: PrimitiveDefinition<TNode, T, TSchema>
  ): PrimitiveDefinition<TNode, T, WithNodeFields<TSchema>>;
}

type Caller = 'definePrimitive' | 'primitiveCatalogEntry';

const typeMismatch = (
  type: string,
  where: string,
  found: unknown,
  caller: Caller = 'definePrimitive'
) =>
  new IsomerError(
    ISOMER_ERROR_CODES.PRIMITIVE_TYPE_MISMATCH,
    `${caller}: primitive "${type}" has ${where} ${JSON.stringify(found)}; leave it out or make it "${type}".`
  );

// `type` goes first, unwrapped: a schema derived with `.partial()` still
// requires it.
const typedSchema = <TSchema extends PrimitiveSchema>(
  type: string,
  schema: TSchema
): TSchema => {
  const declared = schema.shape.type as ZodType | undefined;
  if (declared === undefined) {
    return prependZodObjectFields(schema, { type: z.literal(type) });
  }
  const literal = unwrapZod(declared);
  const values = zodLiteralValues(literal);
  if (values?.length !== 1 || values[0] !== type) {
    throw typeMismatch(
      type,
      'a schema whose `type` is',
      values ?? zodDefType(literal)
    );
  }
  return prependZodObjectFields(schema, { type: literal });
};

/**
 * The schema a primitive of `type` validates against: `schema` with
 * `type: z.literal(type)` first, the `id` and `surfaces` every node carries,
 * and closed to unknown keys unless it is a `z.looseObject`.
 *
 * {@link definePrimitive} builds `definition.schema` with it. A pack whose
 * contracts are exported without renderers exports this instead.
 */
export const primitiveNodeSchema = <
  const TType extends string,
  TSchema extends PrimitiveSchema,
>(
  type: TType,
  schema: SchemaInput<TType, TSchema>
): WithNodeFields<TypedPrimitiveSchema<TType, TSchema>> =>
  withNodeFields(typedSchema(type, schema)) as unknown as WithNodeFields<
    TypedPrimitiveSchema<TType, TSchema>
  >;

const withType = (
  type: string,
  node: unknown,
  where: string,
  caller: Caller
): unknown => {
  const record = node as Record<string, unknown>;
  if (!('type' in record)) {
    return { type, ...record };
  }
  if (record.type !== type) {
    throw typeMismatch(type, where, record.type, caller);
  }
  return node;
};

// A primitive whose schema has its own `node` field takes bare examples only.
const isNamedExample = (
  entry: object,
  schema: PrimitiveSchema
): entry is { node: unknown } =>
  !('type' in entry) && 'node' in entry && !Object.hasOwn(schema.shape, 'node');

const typedExamples = (
  type: string,
  schema: PrimitiveSchema,
  examples: readonly object[],
  caller: Caller
): object[] =>
  examples.map((entry) =>
    isNamedExample(entry, schema)
      ? {
          ...entry,
          node: withType(type, entry.node, 'an example of type', caller),
        }
      : (withType(type, entry, 'an example of type', caller) as object)
  );

const completeCatalog = (
  type: string,
  schema: PrimitiveSchema,
  catalog: PrimitiveCatalogInput<PrimitiveNode>,
  [first]: readonly object[],
  caller: Caller
): PrimitiveCatalogEntry => {
  if (catalog.type !== undefined && catalog.type !== type) {
    throw typeMismatch(type, 'a `catalog.type` of', catalog.type, caller);
  }
  const example =
    catalog.example === undefined
      ? first && (isNamedExample(first, schema) ? first.node : first)
      : withType(type, catalog.example, 'a `catalog.example` of type', caller);
  if (example === undefined) {
    throw new IsomerError(
      ISOMER_ERROR_CODES.MISSING_PRIMITIVE_EXAMPLE,
      `${caller}: primitive "${type}" has no \`catalog.example\` and no examples to take one from.`
    );
  }
  const description = catalog.description ?? schema.description;
  if (
    catalog.type === type &&
    catalog.example === example &&
    catalog.description === description
  ) {
    return catalog as PrimitiveCatalogEntry;
  }
  const { type: _type, example: _example, ...rest } = catalog;
  return {
    type,
    ...rest,
    example: example,
    ...(catalog.description === undefined && description !== undefined
      ? { description }
      : {}),
  };
};

/**
 * The catalog entry {@link definePrimitive} completes, for a contract exported without renderers: `type` filled in, `example` defaulted to the first example, and `description` to the schema's.
 */
export const primitiveCatalogEntry = <
  const TType extends string,
  TSchema extends PrimitiveSchema,
>({
  type,
  schema,
  catalog,
  examples,
}: Pick<
  PrimitiveInput<TType, TSchema>,
  'type' | 'schema' | 'catalog' | 'examples'
>): PrimitiveCatalogEntry & {
  type: TType;
  example: PrimitiveNodeOf<TType, TSchema>;
} =>
  completeCatalog(
    type,
    schema,
    catalog as PrimitiveCatalogInput<PrimitiveNode>,
    typedExamples(type, schema, examples, 'primitiveCatalogEntry'),
    'primitiveCatalogEntry'
  ) as PrimitiveCatalogEntry & {
    type: TType;
    example: PrimitiveNodeOf<TType, TSchema>;
  };

/**
 * Declares one primitive. `type` is written once; the schema ({@link primitiveNodeSchema}), the examples and the catalog entry ({@link primitiveCatalogEntry}) are completed from it, and renderers receive the schema's input.
 *
 * A pack normally calls the form {@link definePrimitiveFor} binds to its own {@link PackTypes}.
 */
export function definePrimitive<
  const TType extends string,
  TSchema extends PrimitiveSchema,
  T extends PackTypes = DefaultPackTypes,
>(
  definition: PrimitiveInput<TType, TSchema, T>
): DefinedPrimitive<TType, TSchema, T>;
/** The pre-0.8 shape. Removed in 0.8.0. */
export function definePrimitive<
  TNode extends PrimitiveNode,
  T extends PackTypes = DefaultPackTypes,
  TSchema extends PrimitiveSchema = PrimitiveSchema,
>(
  definition: PrimitiveDefinition<TNode, T, TSchema>
): PrimitiveDefinition<TNode, T, WithNodeFields<TSchema>>;
export function definePrimitive(
  definition:
    | PrimitiveInput<string, PrimitiveSchema, PackTypes>
    | PrimitiveDefinition<PrimitiveNode, PackTypes>
): AnyPrimitiveDefinition {
  const { type, schemaFor, schema, catalog, examples } = definition;
  const nodes = typedExamples(type, schema, examples, 'definePrimitive');
  return {
    ...definition,
    catalog: completeCatalog(
      type,
      schema,
      catalog as PrimitiveCatalogInput<PrimitiveNode>,
      nodes,
      'definePrimitive'
    ),
    examples: nodes as AnyPrimitiveDefinition['examples'],
    schema: primitiveNodeSchema(type, schema),
    // Both forms get the node fields, or a container would accept `id` and
    // `surfaces` standalone and reject them inside a composition.
    ...(schemaFor
      ? {
          schemaFor: (bodyNodeSchema: ZodType<unknown>) =>
            primitiveNodeSchema(type, schemaFor(bodyNodeSchema)),
        }
      : {}),
  };
}

/**
 * {@link definePrimitive} bound to one pack's {@link PackTypes}.
 *
 * ```ts
 * const define = definePrimitiveFor<SlidesPackTypes>();
 * export const note = define({ type: 'note', … });
 * ```
 */
export const definePrimitiveFor = <T extends PackTypes>(): DefinePrimitive<T> =>
  definePrimitive;

/**
 * `.extend()` on a generic `ZodObject` widens the shape to `any`, so the
 * return type is rebuilt from `TSchema`'s shape. The brand on a field schema
 * stays on that same object at runtime.
 */
export type WithNodeFields<TSchema extends PrimitiveSchema> =
  TSchema extends ZodObject<infer Shape>
    ? ZodObject<
        Shape & {
          id: ReturnType<typeof bodyNodeIdSchema.optional>;
          surfaces: ReturnType<typeof bodyNodeSurfacesSchema.optional>;
        }
      >
    : PrimitiveSchema;

// Marks the field schemas `definePrimitive` adds. A schema derived from a
// defined one shares them by reference, and `Symbol.for` matches across ESM and
// CommonJS copies of the SDK.
const NODE_FIELD = Symbol.for('elastic.isomer.node_field');

const nodeField = <T extends ZodType>(schema: T): T =>
  Object.defineProperty(schema, NODE_FIELD, { value: true });

const NODE_FIELDS = {
  id: nodeField(bodyNodeIdSchema.optional()),
  surfaces: nodeField(bodyNodeSurfacesSchema.optional()),
};

const OPTIONAL: ReadonlySet<string> = new Set(['optional']);

const isNodeField = (schema: unknown): boolean => {
  let current = schema;
  while (current && typeof current === 'object') {
    if (Object.hasOwn(current, NODE_FIELD)) {
      return true;
    }
    current = unwrapZodOnce(current, OPTIONAL);
  }
  return false;
};

const withNodeFields = <TSchema extends PrimitiveSchema>(
  schema: TSchema
): WithNodeFields<TSchema> => {
  const reserved = Object.keys(NODE_FIELDS).find(
    (field) =>
      Object.hasOwn(schema.shape, field) && !isNodeField(schema.shape[field])
  );
  if (reserved) {
    throw new IsomerError(
      ISOMER_ERROR_CODES.RESERVED_NODE_FIELD,
      `definePrimitive: a primitive schema cannot declare \`${reserved}\`; every body node has it.`
    );
  }
  const extended = schema.extend(NODE_FIELDS);
  return (
    zodObjectHasCatchall(schema) ? extended : extended.strict()
  ) as WithNodeFields<TSchema>;
};
