/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// One `snapshot` or `html` render reads a chart node several times: its height
// estimate, then a style-collecting pass and the drawn pass, each resolving
// the Scene and drawing it. Every read happens in one synchronous call, so a
// cache that lives until the current task ends serves them all, and holds
// nothing once the render returns. A node hit is served only while its
// content is unchanged.

import type { ReactNode } from 'react';

import { afterTask } from '../after_task';
import { resolveChart } from '../primitives/resolve_chart';
import type { ResolveChartOptions } from '../resolve';
import type { Scene, SceneRenderEnv, SceneSize } from '../scene';

import type { ChartNode, ReactSceneRenderer, SceneResolver } from './context';

/** Resolves and draws each chart node once per render. */
export interface SceneCache {
  /** `resolveScene(node, options)`, once per node and options; with the pack's own resolver, a chart that only stamps its `size` resolves once for every size. */
  readonly resolve: (
    node: ChartNode,
    options: ResolveChartOptions,
    resolveScene: SceneResolver
  ) => Scene;
  /** `renderer.render(scene, env)`, once per Scene, renderer, environment, `fillWidth`, style scope and event receiver. */
  readonly draw: (
    scene: Scene,
    renderer: ReactSceneRenderer,
    env: SceneRenderEnv,
    receivers: DrawingReceivers
  ) => ReactNode;
  /** `derive()`, once per `source` content. */
  readonly share: <T extends object>(source: T, derive: () => T) => T;
}

/** What a drawing's classes and events reach, beyond its env. */
export interface DrawingReceivers {
  /** The collector `env.resolveClassName` records into, or the resolver itself when that is unknown. */
  readonly styles: unknown;
  /** The context `env.onEvent` calls, when it is set. */
  readonly events: object | undefined;
}

interface Drawing extends DrawingReceivers {
  readonly renderer: ReactSceneRenderer;
  readonly environment: SceneRenderEnv['environment'];
  readonly fillWidth: boolean;
  readonly nodeId: string | undefined;
  readonly dark: Scene | undefined;
  readonly drawn: ReactNode;
}

interface Turn {
  // Keyed weakly, so a node or Scene a render has let go of is freed even
  // before the task ends.
  readonly scenes: WeakMap<ChartNode, Map<string, Fingerprinted<Scene>>>;
  readonly drawings: WeakMap<Scene, Drawing[]>;
  readonly shared: WeakMap<object, Fingerprinted<object>>;
}

interface Fingerprinted<T> {
  readonly fingerprint: string | undefined;
  readonly value: T;
}

const isColumn = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  typeof value.id === 'string' &&
  'type' in value &&
  typeof value.type === 'string' &&
  'role' in value &&
  typeof value.role === 'string';

// Stricter than key names: `display` and `colors.byKey` are records keyed by free text, whose values are never columns.
const isData = (holder: object): boolean =>
  'columns' in holder &&
  Array.isArray(holder.columns) &&
  holder.columns.length > 0 &&
  holder.columns.every(isColumn) &&
  'rows' in holder &&
  Array.isArray(holder.rows);

// A `data` table's or a column's `source` is opaque host meta that no Scene reads.
const isOpaqueSource = (holder: object, key: string): boolean =>
  key === 'source' && (isData(holder) || isColumn(holder));

// `undefined` for content that does not serialize, which is never reused.
const fingerprintOf = (source: object): string | undefined => {
  try {
    return JSON.stringify(
      source,
      function (this: object, key: string, value: unknown): unknown {
        return isOpaqueSource(this, key) ? undefined : value;
      }
    );
  } catch {
    return undefined;
  }
};

// `resolveChart` only stamps `size` on these kinds' Scenes; `legacyMetric` lays out against it.
const stampsSize = (node: ChartNode, resolveScene: SceneResolver): boolean =>
  resolveScene === resolveChart && node.type !== 'legacyMetric';

// `size` where `sceneBase` puts it, after `scheme`.
const withSize = (scene: Scene, size: SceneSize): Scene =>
  Object.fromEntries(
    Object.entries(scene).flatMap((entry) =>
      entry[0] === 'scheme' ? [entry, ['size', size]] : [entry]
    )
  ) as unknown as Scene;

const optionsKey = ({
  scheme,
  size,
  locale,
  timeZone,
}: ResolveChartOptions): string =>
  JSON.stringify([scheme, size?.width, size?.height, locale, timeZone]);

/**
 * A cache whose entries last until the current task ends.
 *
 * `snapshot` and `html` draw the copy of a node they validated, so their
 * entries are that render's alone; a host's own node on `react` is cached for
 * the task it renders in. A drawing is shared across a render's style passes,
 * which share a collector; another collector or event receiver draws afresh.
 */
export const createSceneCache = (): SceneCache => {
  let turn: Turn | undefined;
  const current = (): Turn => {
    if (!turn) {
      turn = {
        scenes: new WeakMap(),
        drawings: new WeakMap(),
        shared: new WeakMap(),
      };
      afterTask(() => {
        turn = undefined;
      });
    }
    return turn;
  };
  return {
    resolve: (node, options, resolveScene) => {
      const { scenes } = current();
      let byOptions = scenes.get(node);
      if (!byOptions) {
        byOptions = new Map();
        scenes.set(node, byOptions);
      }
      const entries = byOptions;
      const fingerprint = fingerprintOf(node);
      const cached = (
        resolveOptions: ResolveChartOptions,
        resolve: () => Scene
      ): Scene => {
        const key = optionsKey(resolveOptions);
        const hit = entries.get(key);
        if (
          hit &&
          fingerprint !== undefined &&
          hit.fingerprint === fingerprint
        ) {
          return hit.value;
        }
        const scene = resolve();
        entries.set(key, { fingerprint, value: scene });
        return scene;
      };
      const { size, ...unsized } = options;
      if (size && stampsSize(node, resolveScene)) {
        return cached(options, () =>
          withSize(
            cached(unsized, () => resolveScene(node, unsized)),
            size
          )
        );
      }
      return cached(options, () => resolveScene(node, options));
    },
    draw: (scene, renderer, env, { styles, events }) => {
      const { drawings } = current();
      let drawn = drawings.get(scene);
      if (!drawn) {
        drawn = [];
        drawings.set(scene, drawn);
      }
      const hit = drawn.find(
        (drawing) =>
          drawing.renderer === renderer &&
          drawing.environment === env.environment &&
          drawing.fillWidth === Boolean(env.fillWidth) &&
          drawing.nodeId === env.nodeId &&
          drawing.dark === env.dark &&
          drawing.styles === styles &&
          drawing.events === events
      );
      if (hit) {
        return hit.drawn;
      }
      const output = renderer.render(scene, env);
      drawn.push({
        renderer,
        environment: env.environment,
        fillWidth: Boolean(env.fillWidth),
        nodeId: env.nodeId,
        dark: env.dark,
        styles,
        events,
        drawn: output,
      });
      return output;
    },
    share: (source, derive) => {
      const { shared } = current();
      const fingerprint = fingerprintOf(source);
      const hit = shared.get(source);
      if (hit && fingerprint !== undefined && hit.fingerprint === fingerprint) {
        return hit.value as typeof source;
      }
      const derived = derive();
      shared.set(source, { fingerprint, value: derived });
      return derived;
    },
  };
};
