/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneElement, isValidElement, type ReactNode } from 'react';

import {
  isVisibleOnSurface,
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
import { createNodeIssueFormatter } from '../validate/node_issues';
import { assertBaseUrl } from '../validate/url';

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
 * owned by another pack still renders.
 */
export interface PrimitiveDispatcher<
  TNode extends PrimitiveNode,
  T extends PackTypes = DefaultPackTypes,
> extends RenderScope<T, TNode> {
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
   * {@link RenderScope.renderSlack}, plus: a node `isSlackAssetType` names
   * becomes an `image` block when `collector` can allocate and the node is
   * visible on `snapshot`, which draws the picture, and
   * `options.baseUrl` and `options.nativeFallback` reach the renderer's env
   * and every child it renders through `scope`, and `nativeFallback` is applied
   * to what it returns. Such a node's `slack` renderer runs first: when it returns
   * a block that carries a fallback, such as a native chart, its blocks win and
   * the picture becomes each such block's fallback. When none carries one, as
   * when the renderer cannot go native and returns its Markdown blocks, the
   * picture is taken and those blocks are discarded.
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
}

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
  const formatIssues = createNodeIssueFormatter(definitions);
  const byType = new Map<string, AnyPrimitiveDefinition>();
  for (const definition of definitions) {
    const existing = byType.get(definition.type);
    if (existing) {
      const label = options.label ? `${options.label}: ` : '';
      throw new IsomerError(
        'DUPLICATE_PRIMITIVE_TYPE',
        `${label}duplicate primitive type "${definition.type}" registered`
      );
    }
    byType.set(definition.type, definition);
  }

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
    parent: RenderScope<T>,
    options: MarkdownNodeOptions
  ): RenderScope<T> =>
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

  const scopeFor = <S extends SurfaceName>(
    surface: S,
    extras: Omit<SurfaceMap<T>[S]['env'], 'scope'>
  ): RenderScope<T> => {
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
    const parent: RenderScope<T> = self;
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
    return renderer?.(safeNode, {
      ...extras,
      scope: scopeFor(surface, extras),
    });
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
    renderOn: (surface, node, extras) => renderOn(surface, node, extras),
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
        errors.push(...formatIssues([[node, path]], result.error.issues, path));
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
