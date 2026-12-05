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

import { serializeMarkdown } from './markdown/builder';
import type { SlackAssetCollector } from './slack/assets';
import type {
  SlackBlock,
  SlackDataVisualizationBlock,
  SlackImageBlock,
} from './slack/blocks';
import { slackDataVisualization } from './slack/data_visualization';
import type { SlackLinkOptions } from './slack/format';
import { markdownContentToEnvelopeBlocks } from './slack/markdown_content';
import { isUnmodeledSlackBlock } from './slack/unmodeled';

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
   * `options.baseUrl` reaches the renderer's env and every child it renders
   * through `scope`. With `options.dataVisualizations`, a native chart from the
   * node's `slack` renderer comes first, with the picture as its fallback.
   */
  renderSlack(
    node: TNode,
    collector?: T['slackCollector'],
    options?: SlackDispatchOptions
  ): readonly T['slackBlock'][];
}

/** Options for {@link PrimitiveDispatcher.renderSlack}. */
export interface SlackDispatchOptions extends SlackLinkOptions {
  /** Whether the host accepts native charts. Applies to this node only: the children a container renders through `scope` get pictures. */
  dataVisualizations?: boolean;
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

  const scopeFor = <S extends SurfaceName>(
    surface: S,
    extras: Omit<SurfaceMap<T>[S]['env'], 'scope'>
  ): RenderScope<T> => {
    const parent: RenderScope<T> = self;
    if (surface === 'slack') {
      const { baseUrl } = extras as Omit<
        SurfaceMap<T>['slack']['env'],
        'scope'
      >;
      return baseUrl === undefined
        ? parent
        : {
            ...parent,
            renderOn: (target, node, targetExtras) =>
              parent.renderOn(
                target,
                node,
                target === 'slack' ? { baseUrl, ...targetExtras } : targetExtras
              ),
            renderSlack: (node, collector) =>
              self.renderSlack(node as TNode, collector, { baseUrl }),
          };
    }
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

  const renderMarkdownContent = (node: TNode): MarkdownContent =>
    renderOn('markdown', node, {}) ?? [];

  // With `native`, a native chart from the `slack` renderer wins, with the picture as its fallback.
  const renderSlackAsset = (
    definition: AnyPrimitiveDefinition,
    node: TNode,
    assets: SlackAssetCollector,
    native?: Omit<SurfaceMap<T>['slack']['env'], 'scope'>
  ): readonly T['slackBlock'][] => {
    const safeNode = sanitizeNode(definition, node);
    if (safeNode === null) {
      return [];
    }
    const rendered =
      native && definition.renderers.slack
        ? renderSanitized('slack', definition, safeNode, native)
        : undefined;
    const blocks = asSlackBlocks(
      rendered === null || rendered === undefined
        ? []
        : isReadonlyArray(rendered)
          ? rendered
          : [rendered]
    );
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
    return asSlackPayload<T['slackBlock']>(
      blocks.some(isNativeChart)
        ? blocks.map((entry) =>
            isNativeChart(entry)
              ? slackDataVisualization(entry, [block])
              : entry
          )
        : [block]
    );
  };

  const renderMarkdown = (node: TNode): string =>
    serializeMarkdown(renderMarkdownContent(node));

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
        ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
      };
      if (assets) {
        return renderSlackAsset(
          definition,
          node,
          assets,
          options.dataVisualizations ? extras : undefined
        );
      }
      // Degrading here rather than in the envelope is what reaches nested
      // children: a container's `slack` renderer recurses through this
      // method, and the envelope only ever sees the container's own output.
      const fromMarkdown = () =>
        asSlackPayload<T['slackBlock']>(
          markdownContentToEnvelopeBlocks(
            renderOn('markdown', node, {}, definition) ?? [],
            options
          )
        );
      const rendered = definition.renderers.slack
        ? renderOn('slack', node, extras, definition)
        : null;
      if (rendered === null) {
        return fromMarkdown();
      }
      if (rendered === undefined) {
        return [];
      }
      return isReadonlyArray(rendered) ? rendered : [rendered];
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

const isReadonlyArray = <T>(value: T | readonly T[]): value is readonly T[] =>
  Array.isArray(value);

/** The picture swap needs a collector that can allocate; any other collector type skips it. */
const isSlackAssetCollector = (value: unknown): value is SlackAssetCollector =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { allocate?: unknown }).allocate === 'function';

const isNativeChart = (
  block: SlackBlock
): block is SlackDataVisualizationBlock =>
  block.type === 'data_visualization' && !isUnmodeledSlackBlock(block);

const asSlackBlocks = <TSlackBlock>(
  blocks: readonly TSlackBlock[]
): readonly SlackBlock[] => blocks as unknown as readonly SlackBlock[];

/** Rebinds checked Block Kit to the erased payload parameter. */
const asSlackPayload = <TSlackBlock>(
  blocks: readonly SlackBlock[]
): readonly TSlackBlock[] => blocks as unknown as readonly TSlackBlock[];
