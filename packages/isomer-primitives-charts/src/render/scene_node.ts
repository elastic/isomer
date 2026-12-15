/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Every chart primitive's `react` renderer is this shim: resolve the node to a
// Scene, pick a renderer, and hand it the Scene. The chart's link is the one
// thing drawn here.

import { createElement, type ReactNode } from 'react';
import {
  layoutWidthOf,
  nodeAnchor,
  sanitizeNavigationHref,
  styleScopeOf,
} from '@elastic/isomer-sdk';

import { tableHeight } from '../primitives/data_table/size';
import type {
  ColorScheme,
  Scene,
  SceneEnvironment,
  SceneRenderEnv,
  SceneSize,
} from '../scene';
import { selectSceneRenderer } from '../scene';
import { toActionEvent } from '../schema';
import { varStyle } from '../styles';
import { CHARTS_THEME } from '../theme';

import { cls } from './cls';
import type {
  ChartNode,
  ChartsReactEnv,
  ReactSceneRenderer,
  SceneResolver,
} from './context';
import {
  type ChartFailureHandler,
  type FailureGuard,
  renderFailure,
} from './failure';
import type { SceneCache } from './scene_cache';
import { sceneModule } from './scene_styles';
import {
  chartSize,
  chartSizeSpecOf,
  chartSizeVars,
  isNominalSize,
} from './size';
import { summarySceneRenderer } from './summary_renderer';

/** What a pack's shims share: how to resolve, and the renderers after the host's. */
export interface SceneShimConfig {
  readonly resolveScene: SceneResolver;
  readonly onFailure?: ChartFailureHandler;
  /** Tried after the host's `sceneRenderers`. The last should support every kind. */
  readonly sceneRenderers: readonly ReactSceneRenderer[];
}

/** A pack's shim config with the cache its renders share. */
export interface SceneShim extends SceneShimConfig {
  readonly cache: SceneCache;
  readonly guard: FailureGuard;
}

const { linkHeight } = CHARTS_THEME.chart;

/** A Scene's link, when its `href` passes the SDK's navigation policy. */
const sceneLink = ({
  interactions: { link },
}: Scene): { readonly href: string; readonly label: string } | undefined => {
  const href = link && sanitizeNavigationHref(link.href);
  return link && href ? { href, label: link.label } : undefined;
};

/** The height a Scene's link line takes below the chart. */
export const linkLineHeight = (scene: Scene): number =>
  sceneLink(scene) ? linkHeight : 0;

/** Where a render is drawing, when the host does not say. */
const detectSceneEnvironment = (): SceneEnvironment =>
  typeof document === 'undefined' ? 'node' : 'browser';

/** The `scheme` a frame's resolved theme carries, if any. */
export const schemeOfTheme = (theme: unknown): ColorScheme | undefined => {
  if (typeof theme !== 'object' || theme === null || !('scheme' in theme)) {
    return undefined;
  }
  const { scheme } = theme;
  return scheme === 'light' || scheme === 'dark' ? scheme : undefined;
};

/** The Scene a `react` or `snapshot` render of `node` draws, at `size` or the host's. */
const resolveForReact = (
  node: ChartNode,
  { context, theme }: Pick<ChartsReactEnv, 'context' | 'theme'>,
  { cache, resolveScene }: SceneShim,
  size: SceneSize | undefined = context?.size,
  scheme: ColorScheme | undefined = context?.scheme ?? schemeOfTheme(theme)
): Scene =>
  cache.resolve(
    node,
    {
      scheme: scheme ?? 'light',
      ...(size && { size }),
      ...(context?.locale && { locale: context.locale }),
      ...(context?.timeZone && { timeZone: context.timeZone }),
    },
    resolveScene
  );

const pickSceneRenderer = (
  scene: Scene,
  environment: SceneEnvironment,
  context: ChartsReactEnv['context'],
  config: SceneShimConfig
): ReactSceneRenderer =>
  selectSceneRenderer(
    [...(context?.sceneRenderers ?? []), ...config.sceneRenderers],
    scene.kind,
    environment
  ) ?? summarySceneRenderer;

const renderEnv = (
  node: ChartNode,
  environment: SceneEnvironment,
  context: ChartsReactEnv['context'],
  dark: Scene | undefined
): SceneRenderEnv => {
  return {
    environment,
    ...(dark && { dark }),
    ...(isNominalSize(context?.size) && { fillWidth: true }),
    ...(node.id !== undefined && { nodeId: node.id }),
    ...(context?.onEvent && {
      onEvent: (event) => context.onEvent?.(toActionEvent(event)),
    }),
    ...(context?.resolveClassName && {
      resolveClassName: context.resolveClassName,
    }),
  };
};

/** The box a chart resolves for without a host size, `width` wide at most; none where its container sizes it. */
const fixedBox = (
  node: ChartNode,
  scene: Scene,
  environment: SceneEnvironment,
  { sized }: ReactSceneRenderer,
  width: number
): SceneSize | undefined => {
  if (sized === true && scene.kind === 'table') {
    return { width, height: tableHeight(scene) };
  }
  const spec = chartSizeSpecOf(node, scene, width);
  return spec && (environment === 'node' || sized === true)
    ? chartSize(spec, width)
    : undefined;
};

/**
 * Draws a chart node through the first renderer that runs here and supports
 * its kind, in one `div` that carries the node anchor, with the Scene's link
 * on a line below it.
 *
 * Without a host `size`, the chart takes its kind's size spec. On Node, or
 * for a `sized` renderer, it resolves for the spec's box at the surface's
 * layout width, else the theme's chart width; in a browser, a
 * `fluid` renderer's box takes the spec's shape and the renderer fills it.
 * A host `size` holds the link line too.
 */
const drawSceneNode = (
  node: ChartNode,
  env: ChartsReactEnv,
  config: SceneShim
): ReactNode => {
  const { context } = env;
  const environment = context?.environment ?? detectSceneEnvironment();
  const unsized = resolveForReact(node, env, config);
  const renderer = pickSceneRenderer(unsized, environment, context, config);
  const link = sceneLink(unsized);
  const width = layoutWidthOf(context) ?? CHARTS_THEME.chart.width;
  const box = context?.size
    ? link && {
        width: context.size.width,
        height: Math.max(0, context.size.height - linkHeight),
      }
    : fixedBox(
        node,
        unsized,
        environment,
        renderer,
        layoutWidthOf(context) ?? CHARTS_THEME.chart.width
      );
  const scene = box ? resolveForReact(node, env, config, box) : unsized;
  const spec =
    !context?.size && !box && environment === 'browser' && renderer.fluid
      ? chartSizeSpecOf(node, unsized, width)
      : undefined;
  // A static drawing bakes its colours in, so an open scheme is drawn for both.
  const open =
    environment === 'node' &&
    (context?.scheme ?? schemeOfTheme(env.theme)) === undefined;
  const dark = open
    ? resolveForReact(node, env, config, box, 'dark')
    : undefined;
  const drawn = config.cache.draw(
    scene,
    renderer,
    renderEnv(node, environment, context, dark),
    {
      styles: styleScopeOf(context) ?? context?.resolveClassName,
      events: context?.onEvent && context,
    }
  );
  const sized = spec && {
    className: cls(context, sceneModule.handles.sized),
    style: varStyle(sceneModule.vars.size, chartSizeVars(spec)),
  };
  if (!link) {
    return createElement(
      'div',
      { ...nodeAnchor(context, node), ...sized },
      drawn
    );
  }
  return createElement(
    'div',
    nodeAnchor(context, node),
    createElement('div', sized ?? null, drawn),
    createElement(
      'a',
      {
        href: link.href,
        title: link.label,
        className: cls(context, sceneModule.handles.link),
        style: varStyle(sceneModule.vars.chrome, {
          ink: unsized.chrome.text,
          fill: unsized.chrome.background,
        }),
      },
      link.label
    )
  );
};

/** {@link drawSceneNode}, or the failure note when resolving or drawing throws. */
export const renderSceneNode = (
  node: ChartNode,
  env: ChartsReactEnv,
  config: SceneShim
): ReactNode =>
  config.guard(
    node,
    () => drawSceneNode(node, env, config),
    () => renderFailure(node, env)
  );
