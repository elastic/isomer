/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BLOCKED_HREF,
  sanitizeNavigationHref,
  type SnapshotHeightOptions,
} from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import {
  markdownContentToEnvelopeBlocks,
  type SlackBlock,
  type SlackNativeFallback,
} from '@elastic/isomer-sdk/slack';

import type { Scene } from '../scene';
import { chartSceneToSlack, sceneToMarkdown, sceneToText } from '../text';
import { CHARTS_THEME } from '../theme';

import type { ChartNode, ChartsReactEnv } from './context';
import { createFailureGuard, FAILURE_HEIGHT, failureText } from './failure';
import { createSceneCache } from './scene_cache';
import {
  linkLineHeight,
  renderSceneNode,
  type SceneShim,
  type SceneShimConfig,
  schemeOfTheme,
} from './scene_node';
import { chartSize, chartSizeSpecOf } from './size';

export type { SceneShim as ChartPrimitiveConfig } from './scene_node';

/** `shimConfig` with the scene cache and failure guard one pack's chart primitives share. */
export const createChartPrimitiveConfig = (
  shimConfig: SceneShimConfig
): SceneShim => ({
  ...shimConfig,
  cache: createSceneCache(),
  guard: createFailureGuard(shimConfig.onFailure),
});

// Surfaces without a render context resolve for the light scheme: their output
// carries text, not colors.
export const resolveForText = (node: ChartNode, config: SceneShim): Scene =>
  config.cache.resolve(node, { scheme: 'light' }, config.resolveScene);

const chartRenderers = <TNode extends ChartNode>(config: SceneShim) => ({
  react: (node: TNode, env: ChartsReactEnv) =>
    renderSceneNode(node, env, config),
  text: (node: TNode) =>
    config.guard(
      node,
      () => sceneToText(resolveForText(node, config)),
      () => failureText(node)
    ),
  markdown: (node: TNode) =>
    config.guard(
      node,
      () => sceneToMarkdown(resolveForText(node, config)),
      () => [md.paragraph(failureText(node))]
    ),
});

/** A `slack` renderer for a chart Slack can draw itself: the chart where it fits, its Markdown where it does not, and its failure text as `markdown` gives it when it cannot resolve. */
const chartSlackRenderer =
  <TNode extends ChartNode>(config: SceneShim) =>
  (
    node: TNode,
    {
      baseUrl,
      nativeFallback,
    }: { baseUrl?: string; nativeFallback?: SlackNativeFallback }
  ): SlackBlock[] =>
    config.guard(
      node,
      () => {
        const slack = 'slack' in node ? node.slack : undefined;
        return chartSceneToSlack(
          resolveForText(node, config),
          baseUrl,
          // Under `summary` the sentences are the fallback, so the summary stays among them.
          slack?.summary === 'none' && nativeFallback === 'summary'
            ? { ...slack, summary: 'above' }
            : slack
        );
      },
      () =>
        markdownContentToEnvelopeBlocks(
          [md.paragraph(failureText(node))],
          baseUrl === undefined ? {} : { baseUrl }
        )
    );

// An unsafe link, which the dispatcher has already replaced with
// `BLOCKED_HREF`, is dropped; the chart still draws. A safe link keeps the
// node, and the dispatcher's repeated calls share one copy, so each pass of a
// render reads the same node and its cached Scene.
const sanitizeLink =
  (config: SceneShim) =>
  <TNode extends ChartNode>(node: TNode): TNode => {
    const { interactions } = node;
    if (!interactions?.link) {
      return node;
    }
    const { link, ...rest } = interactions;
    const href =
      link.href === BLOCKED_HREF ? null : sanitizeNavigationHref(link.href);
    if (href === link.href) {
      return node;
    }
    return config.cache.share(node, () => ({
      ...node,
      interactions: href === null ? rest : { ...rest, link: { ...link, href } },
    }));
  };

/** A chart's `snapshot` height: its size spec's box on Node, which is where `snapshot` draws, at the page's content width, and its link line. */
const snapshotHeight =
  (config: SceneShim) =>
  (
    node: ChartNode,
    { width = CHARTS_THEME.chart.width, theme }: SnapshotHeightOptions = {}
  ): number =>
    config.guard(
      node,
      () => {
        // The scheme `snapshot` draws in, so its drawn pass reuses this Scene.
        const scene = config.cache.resolve(
          node,
          { scheme: schemeOfTheme(theme) ?? 'light' },
          config.resolveScene
        );
        const spec = chartSizeSpecOf(node, scene, width);
        return (
          (spec ? chartSize(spec, width).height : 0) + linkLineHeight(scene)
        );
      },
      () => FAILURE_HEIGHT
    );

/** The `sanitize`, `metrics` and `renderers` every chart primitive's definition spreads, drawing through `config`. */
export const chartPrimitiveParts = <TNode extends ChartNode>(
  config: SceneShim
) => ({
  sanitize: sanitizeLink(config),
  metrics: { snapshotHeight: snapshotHeight(config) },
  renderers: chartRenderers<TNode>(config),
});

/** {@link chartPrimitiveParts} with a `slack` renderer for a chart Slack can draw itself. */
export const slackChartPrimitiveParts = <TNode extends ChartNode>(
  config: SceneShim
) => {
  const parts = chartPrimitiveParts<TNode>(config);
  return {
    ...parts,
    renderers: { ...parts.renderers, slack: chartSlackRenderer<TNode>(config) },
  };
};
