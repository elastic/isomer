/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneElement, isValidElement, type ReactNode } from 'react';

import {
  type AnySurfaceName,
  assertSurfaceName,
  isVisibleOnSurface,
  SURFACE_NAMES,
  type SurfaceName,
} from '../composition/body_node_base';
import { IsomerError } from '../composition/error';
import type { MarkdownContent } from '../define/markdown_content';
import {
  type AnyPrimitiveDefinition,
  type DefaultPackTypes,
  type PackTypes,
  type PrimitiveNode,
  type PrimitiveStyleCollectionContext,
  type Renderer,
  type RenderScope,
  type SnapshotHeightOptions,
  type SurfaceMap,
} from '../define/primitive_module';
import {
  type AnySurfaceDefinition,
  surfaceRendererOf,
} from '../define/surface_definition';
import { createNodeIssueFormatter } from '../validate/node_issues';
import { assertBaseUrl } from '../validate/url';

import { append } from './append';
import { serializeMarkdown } from './markdown/builder';
import type { MarkdownNodeOptions } from './markdown/envelope';
import type { SlackAssetCollector } from './slack/assets';
import type { SlackBlock, SlackImageBlock } from './slack/blocks';
import {
  slackFallbackOf,
  type SlackNodeOptions,
  slackNodeOptions,
  slackWithFallback,
  withNativeFallback,
} from './slack/fallback';
import { markdownContentToEnvelopeBlocks } from './slack/markdown_content';

/**
 * Renders a node on any surface by looking its `type` up in one flattened
 * inventory.
 *
 * The seam that makes packs composable: a container recurses through the
 * {@link RenderScope} it is passed rather than through its own pack, so a node
 * owned by another pack still renders. It has no {@link RenderScope.render}:
 * that needs the surface a render is on, which only a renderer's scope knows.
 */
export interface PrimitiveDispatcher<
  TNode extends PrimitiveNode,
  T extends PackTypes = DefaultPackTypes,
> extends Omit<RenderScope<T, TNode>, 'render'> {
  /**
   * The node's `react` renderer, gated on `snapshot` visibility and keyed for a
   * frame's sibling list. `key` must be unique among those siblings.
   * `theme` is the frame's resolved palette for this render, or `undefined`
   * outside a frame.
   */
  renderSnapshot(
    node: TNode,
    context: T['context'],
    theme: T['theme'] | undefined,
    key: string
  ): ReactNode;
  /**
   * {@link RenderScope.renderSlack}, with `options` reaching every renderer it runs and `nativeFallback` applied to what it returns.
   *
   * A node `isSlackAssetType` names, visible on `snapshot`, becomes an `image` block when `collector` can allocate, unless its `slack` renderer returns a block carrying a fallback, such as a native chart: then those blocks win, and the picture becomes each one's fallback.
   */
  renderSlack(
    node: TNode,
    collector?: T['slackCollector'],
    options?: SlackNodeOptions
  ): readonly T['slackBlock'][];
  /** {@link RenderScope.renderMarkdown}, plus: `options.baseUrl` reaches the renderer's env and every child it renders through `scope`. */
  renderMarkdown(node: TNode, options?: MarkdownNodeOptions): string;
  /** {@link RenderScope.renderMarkdownContent}, with `options` as {@link renderMarkdown} takes them. */
  renderMarkdownContent(
    node: TNode,
    options?: MarkdownNodeOptions
  ): MarkdownContent;
}

/**
 * Which of a definition's renderers each surface dispatches to.
 *
 * `snapshot` maps to `react`: a rasterizer lays out the pack's DOM tree and
 * stylesheet, so the two surfaces differ only in visibility and in what
 * surrounds them.
 */
const RENDERER_FOR_SURFACE = {
  react: 'react',
  snapshot: 'react',
  text: 'text',
  markdown: 'markdown',
  slack: 'slack',
} as const satisfies Record<
  SurfaceName,
  keyof AnyPrimitiveDefinition['renderers']
>;

/** Runtime facts {@link createPrimitiveDispatcher} cannot derive from the inventory. */
export interface PrimitiveDispatcherOptions {
  /** Names this dispatcher in error messages. */
  label?: string;
  /**
   * Which node types render as a picture rather than as text, so the Slack
   * surface uploads an image instead of degrading to markdown. Supplied by the
   * runtime from each pack's `slackAssetTypes`.
   */
  isSlackAssetType?: ((type: string) => boolean) | undefined;
  /**
   * Surfaces beyond the built-in {@link SURFACE_NAMES} that `renderOn` draws
   * nodes on, each by its {@link SurfaceDefinition} rules.
   */
  surfaces?: readonly AnySurfaceDefinition[] | undefined;
}

const BUILT_IN_SURFACES: ReadonlySet<string> = new Set(SURFACE_NAMES);

const isBuiltInSurface = (surface: string): surface is SurfaceName =>
  BUILT_IN_SURFACES.has(surface);

/** A renderer as the dispatcher calls it, every type erased. */
type ErasedRenderer = (node: unknown, env: object) => unknown;

/** A {@link RenderScope} before {@link RenderScope.render} binds it to a surface. */
type UnboundScope<T extends PackTypes> = Omit<RenderScope<T>, 'render'>;

/**
 * Flattens `definitions` into one type-keyed inventory.
 *
 * Throws on a duplicate `type`: two packs claiming one node type has no correct
 * resolution, so it fails at construction rather than resolving arbitrarily per
 * render.
 */
export const createPrimitiveDispatcher = <
  TNode extends PrimitiveNode,
  T extends PackTypes = DefaultPackTypes,
>(
  definitions: readonly AnyPrimitiveDefinition[],
  options: PrimitiveDispatcherOptions = {}
): PrimitiveDispatcher<TNode, T> => {
  const { isSlackAssetType } = options;
  const label = options.label ? `${options.label}: ` : '';
  const formatIssues = createNodeIssueFormatter(definitions);
  const byType = new Map<string, AnyPrimitiveDefinition>();
  for (const definition of definitions) {
    const existing = byType.get(definition.type);
    if (existing) {
      throw new IsomerError(
        'DUPLICATE_PRIMITIVE_TYPE',
        `${label}duplicate primitive type "${definition.type}" registered`
      );
    }
    byType.set(definition.type, definition);
  }
  const registered = indexSurfaces(options.surfaces ?? [], byType, label);

  const getDefinition = (node: TNode): AnyPrimitiveDefinition => {
    const definition = byType.get(node.type);
    if (!definition) {
      throw new IsomerError(
        'UNKNOWN_PRIMITIVE_TYPE',
        `Unknown primitive type "${node.type}"`
      );
    }
    return definition;
  };

  const sanitizeNode = (
    definition: AnyPrimitiveDefinition,
    node: TNode
  ): TNode | null => {
    const sanitize = definition.sanitize as
      ((node: TNode) => TNode | null) | undefined;
    return sanitize ? sanitize(node) : node;
  };

  // Assigned after helpers that close over this binding.
  // eslint-disable-next-line prefer-const
  let self: PrimitiveDispatcher<TNode, T>;

  // `parent` with `options` carried to every Markdown render reached through it.
  const withMarkdownOptions = (
    parent: UnboundScope<T>,
    options: MarkdownNodeOptions
  ): UnboundScope<T> =>
    options.baseUrl === undefined
      ? parent
      : {
          ...parent,
          renderOn: (target, node, targetExtras) =>
            parent.renderOn(
              target,
              node,
              target === 'markdown'
                ? { ...options, ...targetExtras }
                : targetExtras
            ),
          renderMarkdown: (node) => self.renderMarkdown(node as TNode, options),
          renderMarkdownContent: (node) =>
            self.renderMarkdownContent(node as TNode, options),
        };

  // What `scope.render` does on a built-in surface: the matching per-surface
  // method, with the parent's extras under `overrides`.
  const renderHere =
    <S extends SurfaceName>(
      surface: S,
      extras: Omit<SurfaceMap<T>[S]['env'], 'scope'>
    ) =>
    (node: PrimitiveNode, overrides: object = {}): unknown => {
      const env = { ...extras, ...overrides };
      switch (surface) {
        case 'text':
          return renderOn('text', node as TNode, env) ?? '';
        case 'markdown':
          return self.renderMarkdownContent(node as TNode, env);
        case 'slack': {
          const { collector, ...options } = env as Omit<
            SurfaceMap<T>['slack']['env'],
            'scope'
          >;
          return self.renderSlack(
            node as TNode,
            collector,
            slackNodeOptions(options)
          );
        }
        default:
          return renderOn(surface, node as TNode, env as never);
      }
    };

  const scopeFor = <S extends SurfaceName>(
    surface: S,
    extras: Omit<SurfaceMap<T>[S]['env'], 'scope'>
  ): RenderScope<T, PrimitiveNode, S> =>
    ({
      ...unboundScopeFor(surface, extras),
      render: renderHere(surface, extras),
    }) as RenderScope<T, PrimitiveNode, S>;

  const unboundScopeFor = <S extends SurfaceName>(
    surface: S,
    extras: Omit<SurfaceMap<T>[S]['env'], 'scope'>
  ): UnboundScope<T> => {
    if (surface === 'markdown') {
      return withMarkdownOptions(self, markdownNodeOptions(extras));
    }
    if (surface === 'slack') {
      const options = slackNodeOptions(extras);
      const parent = withMarkdownOptions(self, markdownNodeOptions(options));
      return Object.keys(options).length === 0
        ? parent
        : {
            ...parent,
            renderOn: (target, node, targetExtras) => {
              if (target !== 'slack') {
                return parent.renderOn(target, node, targetExtras);
              }
              const env = { ...options, ...targetExtras };
              const rendered = parent.renderOn(target, node, env);
              return rendered === undefined
                ? undefined
                : asSlackPayload(
                    withNativeFallback(
                      asSlackBlocks(
                        isReadonlyArray(rendered) ? rendered : [rendered]
                      ),
                      env.nativeFallback
                    )
                  );
            },
            renderSlack: (node, collector) =>
              self.renderSlack(node as TNode, collector, options),
          };
    }
    const parent: UnboundScope<T> = self;
    if (surface !== 'snapshot') {
      return parent;
    }
    const { theme } = extras as Omit<SurfaceMap<T>['snapshot']['env'], 'scope'>;
    return {
      ...parent,
      renderReact: (node, ...context) =>
        parent.renderOn('snapshot', node, {
          context: context[0] ?? {},
          theme,
        }),
    };
  };

  // `definition` skips the lookup when the caller already holds it.
  const renderOn = <S extends SurfaceName>(
    surface: S,
    node: TNode,
    extras: Omit<SurfaceMap<T>[S]['env'], 'scope'>,
    definition?: AnyPrimitiveDefinition
  ): SurfaceMap<T>[S]['output'] | undefined => {
    if (!isVisibleOnSurface(node, surface)) {
      return undefined;
    }
    const resolved = definition ?? getDefinition(node);
    const safeNode = sanitizeNode(resolved, node);
    return safeNode === null
      ? undefined
      : renderSanitized(surface, resolved, safeNode, extras);
  };

  // `renderOn` for a node its sanitizer has already run on.
  const renderSanitized = <S extends SurfaceName>(
    surface: S,
    definition: AnyPrimitiveDefinition,
    safeNode: TNode,
    extras: Omit<SurfaceMap<T>[S]['env'], 'scope'>
  ): SurfaceMap<T>[S]['output'] | undefined => {
    const renderer = definition.renderers[RENDERER_FOR_SURFACE[surface]] as
      Renderer<TNode, S, T> | undefined;
    // `S` is generic here, so TypeScript cannot pair the scope with its entry.
    return renderer?.(safeNode, {
      ...extras,
      scope: scopeFor(surface, extras),
    } as SurfaceMap<T>[S]['env']);
  };

  // `renderOn` for a surface that is not built in: one path for every
  // registered surface, in the order `SurfaceDefinition` documents.
  const renderRegistered = (
    surface: AnySurfaceDefinition,
    node: TNode,
    extras: object
  ): unknown => {
    if (!isVisibleOnSurface(node, surface)) {
      return undefined;
    }
    const definition = getDefinition(node);
    const safeNode = sanitizeNode(definition, node);
    if (safeNode === null) {
      return undefined;
    }
    const renderer = (surfaceRendererOf(definition, surface) ??
      surface.fallback) as ErasedRenderer | undefined;
    const reusing =
      renderer !== undefined &&
      surface.renderer !== undefined &&
      renderer ===
        (definition.renderers as Record<string, unknown>)[surface.renderer];
    return renderer?.(safeNode, {
      ...extras,
      scope: registeredScopeFor(surface, extras, reusing),
    });
  };

  const renderAnyOn = (
    surface: AnySurfaceName,
    node: TNode,
    extras: object
  ): unknown =>
    isBuiltInSurface(surface)
      ? renderOn(surface, node, extras as never)
      : renderRegistered(
          registered.get(surface) ?? { name: surface },
          node,
          extras
        );

  // Inside a reused renderer, what it asks of its own surface comes back to
  // this one, as `snapshot`'s scope keeps a child on `snapshot`.
  // `reusing` says the reused renderer is the one drawing, so `render` returns
  // what its surface's method would; any other renderer gets the raw output.
  const registeredScopeFor = (
    surface: AnySurfaceDefinition,
    extras: object,
    reusing: boolean
  ): RenderScope<T> => {
    const { name, renderer: reused } = surface;
    const here = (node: PrimitiveNode, childExtras: object = extras) =>
      renderAnyOn(name, node as TNode, childExtras);
    const render = (node: PrimitiveNode, overrides: object = {}): unknown => {
      const rendered = here(node, { ...extras, ...overrides });
      return reusing ? normalizeReused(reused, rendered) : rendered;
    };
    if (reused === undefined) {
      return { ...self, render };
    }
    return {
      ...self,
      render,
      // A child on this surface keeps what the render was given, as
      // `baseUrl` reaches a built-in surface's children through its scope.
      renderOn: ((target, node, targetExtras) =>
        target === reused
          ? here(node, { ...extras, ...targetExtras })
          : renderAnyOn(
              target,
              node as TNode,
              targetExtras
            )) as RenderScope<T>['renderOn'],
      ...(reused === 'react'
        ? {
            renderReact: (node, ...context) =>
              here(node, { ...extras, context: context[0] ?? {} }) as ReactNode,
          }
        : {}),
      ...(reused === 'text'
        ? { renderText: (node) => (here(node) as string | undefined) ?? '' }
        : {}),
      ...(reused === 'markdown'
        ? {
            renderMarkdown: (node) =>
              serializeMarkdown(
                (here(node) as MarkdownContent | undefined) ?? []
              ),
            renderMarkdownContent: (node) =>
              (here(node) as MarkdownContent | undefined) ?? [],
          }
        : {}),
      ...(reused === 'slack'
        ? {
            renderSlack: (node) => {
              const rendered = here(node) as
                T['slackBlock'] | readonly T['slackBlock'][] | undefined;
              return rendered === undefined
                ? []
                : isReadonlyArray(rendered)
                  ? rendered
                  : [rendered];
            },
          }
        : {}),
    } satisfies RenderScope<T>;
  };

  const renderMarkdownContent = (
    node: TNode,
    options: MarkdownNodeOptions = {}
  ): MarkdownContent => {
    assertBaseUrl(options.baseUrl, 'Markdown');
    return renderOn('markdown', node, markdownNodeOptions(options)) ?? [];
  };

  const renderSlackAsset = (
    definition: AnyPrimitiveDefinition,
    node: TNode,
    assets: SlackAssetCollector,
    extras: Omit<SurfaceMap<T>['slack']['env'], 'scope'>
  ): readonly T['slackBlock'][] => {
    const safeNode = sanitizeNode(definition, node);
    if (safeNode === null) {
      return [];
    }
    const rendered = renderSanitized('slack', definition, safeNode, extras);
    const altText =
      (isVisibleOnSurface(safeNode, 'text') &&
        renderSanitized('text', definition, safeNode, {})) ||
      node.type;
    const ref = assets.allocate(safeNode, altText);
    const block = {
      type: 'image',
      alt_text: altText,
      slack_file: { ref },
    } satisfies SlackImageBlock;
    const blocks =
      rendered === undefined
        ? []
        : asSlackBlocks(isReadonlyArray(rendered) ? rendered : [rendered]);
    return asSlackPayload<T['slackBlock']>(
      blocks.some((entry) => slackFallbackOf(entry))
        ? blocks.map((entry) =>
            slackFallbackOf(entry) ? slackWithFallback(entry, [block]) : entry
          )
        : [block]
    );
  };

  const renderMarkdown = (node: TNode, options?: MarkdownNodeOptions): string =>
    serializeMarkdown(renderMarkdownContent(node, options));

  self = {
    definitions,
    getDefinition,
    renderOn: (surface, node, extras) => renderAnyOn(surface, node, extras),
    // `{}` only ever runs when the argument was optional, which
    // `ReactContextArg` allows exactly when `{}` is a complete context.
    renderReact: (node, ...context) =>
      renderOn('react', node, {
        context: context[0] ?? {},
      }),
    collectStyles: (node, styles, context) => {
      const definition = getDefinition(node);
      const collectStyles = definition.collectStyles as
        | ((
            node: TNode,
            env: {
              styles: T['collector'];
              context: PrimitiveStyleCollectionContext;
            }
          ) => void)
        | undefined;
      collectStyles?.(node, { styles, context });
    },
    renderSnapshot: (node, context, theme, key) => {
      const rendered = renderOn('snapshot', node, { context, theme });
      // The frame hands these to React as an array; a `key` has to sit on the
      // element itself, since wrapping in a Fragment would hide the single
      // root an image backend lays out from.
      return isValidElement(rendered)
        ? cloneElement(rendered, { key })
        : rendered;
    },
    renderText: (node) => renderOn('text', node, {}) ?? '',
    renderMarkdown,
    renderMarkdownContent,
    renderSlack: (node, collector, options = {}) => {
      if (!isVisibleOnSurface(node, 'slack')) {
        return [];
      }
      const definition = getDefinition(node);
      const assets =
        isSlackAssetCollector(collector) &&
        isSlackAssetType?.(node.type) &&
        isVisibleOnSurface(node, 'snapshot')
          ? collector
          : undefined;
      const extras = {
        ...(collector === undefined ? {} : { collector }),
        ...slackNodeOptions(options),
      };
      const withFallback = (
        blocks: readonly T['slackBlock'][]
      ): readonly T['slackBlock'][] =>
        asSlackPayload(
          withNativeFallback(asSlackBlocks(blocks), options.nativeFallback)
        );
      if (assets) {
        return withFallback(renderSlackAsset(definition, node, assets, extras));
      }
      if (!definition.renderers.slack) {
        // Degrading here rather than in the envelope is what reaches nested
        // children: a container's `slack` renderer recurses through this
        // method, and the envelope only ever sees the container's own output.
        return asSlackPayload<T['slackBlock']>(
          markdownContentToEnvelopeBlocks(
            renderOn(
              'markdown',
              node,
              markdownNodeOptions(options),
              definition
            ) ?? [],
            options
          )
        );
      }
      const rendered = renderOn('slack', node, extras, definition);
      if (rendered === undefined) {
        return [];
      }
      return withFallback(isReadonlyArray(rendered) ? rendered : [rendered]);
    },
    estimateSnapshotHeight: (node, options = {}) => {
      if (!isVisibleOnSurface(node, 'snapshot')) {
        return 0;
      }
      const snapshotHeight = getDefinition(node).metrics?.snapshotHeight as
        ((node: TNode, options: SnapshotHeightOptions) => number) | undefined;
      return snapshotHeight?.(node, options) ?? 0;
    },
    validate: (node, path, errors) => {
      const result = getDefinition(node).schema.safeParse(node, {
        reportInput: true,
      });
      if (!result.success) {
        append(errors, formatIssues(node, [node], result.error.issues, path));
      }
    },
  };
  return self;
};

/** `options`' own {@link MarkdownNodeOptions}, leaving out those unset. */
const markdownNodeOptions = ({
  baseUrl,
}: MarkdownNodeOptions): MarkdownNodeOptions =>
  baseUrl === undefined ? {} : { baseUrl };

/**
 * A registered surface's output, as the reused surface's per-surface method
 * returns it: `''` for `text`, `[]` for `markdown`, and an array for `slack`.
 */
const normalizeReused = (
  reused: AnySurfaceName | undefined,
  rendered: unknown
): unknown => {
  switch (reused) {
    case 'text':
      return rendered ?? '';
    case 'markdown':
      return rendered ?? [];
    case 'slack':
      return rendered === undefined
        ? []
        : isReadonlyArray(rendered)
          ? rendered
          : [rendered];
    default:
      return rendered;
  }
};

const isReadonlyArray = <T>(value: T | readonly T[]): value is readonly T[] =>
  Array.isArray(value);

/** The picture swap needs a collector that can allocate; any other collector type skips it. */
const isSlackAssetCollector = (value: unknown): value is SlackAssetCollector =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { allocate?: unknown }).allocate === 'function';

const asSlackBlocks = <TSlackBlock>(
  blocks: readonly TSlackBlock[]
): readonly SlackBlock[] => blocks as unknown as readonly SlackBlock[];

/** Rebinds checked Block Kit to the erased payload parameter. */
const asSlackPayload = <TSlackBlock>(
  blocks: readonly SlackBlock[]
): readonly TSlackBlock[] => blocks as unknown as readonly TSlackBlock[];

/**
 * `surfaces` by name, after checking each name and that every key of its
 * `renderers` names a primitive the inventory holds.
 */
const indexSurfaces = (
  surfaces: readonly AnySurfaceDefinition[],
  byType: ReadonlyMap<string, unknown>,
  label: string
): ReadonlyMap<string, AnySurfaceDefinition> => {
  const indexed = new Map<string, AnySurfaceDefinition>();
  for (const surface of surfaces) {
    const { name } = surface;
    assertSurfaceName(name, label);
    if (isBuiltInSurface(name) || indexed.has(name)) {
      throw new IsomerError(
        'DUPLICATE_SURFACE',
        `${label}surface "${name}" is registered more than once`
      );
    }
    for (const type of Object.keys(surface.renderers ?? {})) {
      if (!byType.has(type)) {
        throw new IsomerError(
          'UNKNOWN_PRIMITIVE_TYPE',
          `${label}surface "${name}" has a renderer for unregistered primitive type "${type}"`
        );
      }
    }
    indexed.set(name, surface);
  }
  return indexed;
};
