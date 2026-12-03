/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  PrimitiveNode,
  StyledRenderContext,
} from '../../define/primitive_module';
import type {
  DistilleryCollector,
  DistilleryHandle,
  PackDistillery,
} from '../../pack/distillery';
import { STYLE_SCOPE } from '../style_scope';

import type { HTMLStyleAdapter } from './envelope';

/** One render's collectors, one per distillery, in the adapter's order. */
export interface DistilleryCollectors<
  THandle extends DistilleryHandle = DistilleryHandle,
> {
  readonly collectors: readonly DistilleryCollector<THandle>[];
}

/**
 * The HTML style adapter for packs authored in Distillate: each handle a
 * renderer resolves is recorded by the distillery whose registry owns its
 * module, and the stylesheet joins every distillery's rules in order.
 *
 * Readable names only: compact names depend on the complete collected set,
 * which does not exist until the markup naming them is written.
 *
 * `THandle` is the distilleries' own handle, which the render context's
 * `resolveClassName` takes.
 */
export const createDistillateStyleAdapter = <
  THandle extends DistilleryHandle = DistilleryHandle,
>(
  distilleries: readonly PackDistillery<THandle>[]
): HTMLStyleAdapter<
  PrimitiveNode,
  DistilleryCollectors<THandle>,
  StyledRenderContext<THandle>
> => {
  const engines = [...new Set(distilleries)];
  const owners = new WeakMap<object, number>();
  // A handle no registry owns is recorded by the first distillery.
  const ownerOf = (handle: THandle): number => {
    let owner = owners.get(handle);
    if (owner === undefined) {
      owner = Math.max(
        0,
        engines.findIndex((engine) =>
          engine.registry.module(handle.moduleName)?.handleList.includes(handle)
        )
      );
      owners.set(handle, owner);
    }
    return owner;
  };
  // Records each handle in the collector of the distillery that owns it.
  const route = (
    collectors: readonly DistilleryCollector<THandle>[],
    handles: readonly THandle[]
  ): string => {
    collectors.forEach((target, index) => {
      const owned = handles.filter((handle) => ownerOf(handle) === index);
      if (owned.length > 0) {
        target.useHandles(owned);
      }
    });
    return handles.map(({ readableName }) => readableName).join(' ');
  };
  const stylesOf = (
    collectors: readonly DistilleryCollector<THandle>[],
    scheme?: 'light' | 'dark'
  ): string =>
    engines
      .map((engine, index) =>
        engine.renderStyles(
          collectors[index]!,
          undefined,
          scheme ? { scheme } : undefined
        )
      )
      .filter(Boolean)
      .join('\n');
  type Context = StyledRenderContext<THandle>;
  const live = new WeakMap<Document | ShadowRoot, Context>();
  const liveContext = (root: Document | ShadowRoot): Context => {
    const collectors = engines.map((engine) =>
      engine.artifactCollector('readable')
    );
    const seen = new WeakSet<object>();
    let element: HTMLStyleElement | undefined;
    let scheduled = false;
    const flush = () => {
      scheduled = false;
      if (element === undefined) {
        const owner = 'head' in root ? root : root.ownerDocument;
        element = owner.createElement('style');
        ('head' in root ? root.head : root).appendChild(element);
      }
      element.textContent = stylesOf(collectors);
    };
    return {
      resolveClassName: (...handles) => {
        const className = route(collectors, handles);
        if (!scheduled && handles.some((handle) => !seen.has(handle))) {
          scheduled = true;
          queueMicrotask(flush);
        }
        handles.forEach((handle) => seen.add(handle));
        return className;
      },
    };
  };
  return {
    createCollector: () => ({
      collectors: engines.map((engine) => engine.artifactCollector('readable')),
    }),
    createRenderContext: (collector) => ({
      resolveClassName: (...handles) => route(collector.collectors, handles),
      [STYLE_SCOPE]: collector,
    }),
    renderStyles: ({ collectors }, { scheme }) => stylesOf(collectors, scheme),
    createLiveRenderContext: (root) => {
      let context = live.get(root);
      if (context === undefined) {
        context = liveContext(root);
        live.set(root, context);
      }
      return context;
    },
  };
};
