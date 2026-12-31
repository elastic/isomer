/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  cloneElement,
  createElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  type Composition,
  contextWith,
  createChildNodeWalker,
  type EnhancementDefinition,
  type PrimitiveDispatcher,
  type PrimitiveNode,
  type PrimitiveRenderContext,
  type ReactContextArg,
  scopeScript,
} from '@elastic/isomer-sdk';
import {
  applyEnhancements,
  type CompositionWrapperOptions,
  renderCompositionContent,
  runEnhancementScript,
  wrapCompositionContent,
} from '@elastic/isomer-sdk/react';

import type { RuntimePackTypes } from '../pack_types';

export type { ReactContextArg };

/** Defaults every `react` render takes unless its own options set them. */
export interface ReactRenderDefaults {
  /** `wrapper` for a render that passes none. */
  wrapper?: boolean | CompositionWrapperOptions;
}

/** What {@link createReactSurface} styles renders with, beyond its required arguments. */
export interface ReactSurfaceStyling<TRenderContext> {
  /** The runtime's style adapter, whose `createLiveRenderContext` fills a browser render's context. */
  styleAdapter?:
    | {
        createLiveRenderContext?(root: Document | ShadowRoot): TRenderContext;
      }
    | undefined;
  /** See {@link ReactRenderDefaults}. */
  defaults?: ReactRenderDefaults | undefined;
}

/** Options for {@link ReactSurface.render} and, without `heading`, {@link ReactSurface.renderNode}. */
export type ReactRenderOptions<TRenderContext = PrimitiveRenderContext> = {
  /** Renders the leading `h2` / `p.sub`. Defaults to `true`. */
  heading?: boolean;
  /**
   * Wraps the content in the `.isomer[.framed][.fluid]` `section` the `html`
   * surface emits. `true` takes the defaults; an object sets `framed`,
   * `fluid`, `theme`, and `defaultAriaLabel`. Absent means bare content.
   */
  wrapper?: boolean | CompositionWrapperOptions;
  /**
   * Ids of the packs' enhancements to render with, or `true` for all of
   * them, as on the `html` surface:
   * those that apply reach every renderer as `context.enhancements`, turn node
   * anchors on when one asks, and run their `script` against the `wrapper`
   * section once it mounts. An id no pack registers is ignored. A new
   * composition or node object mounts a fresh section, so keep it stable
   * across re-renders. A `script` needs `wrapper`.
   */
  enhancements?: readonly string[] | true;
} & (Record<string, never> extends TRenderContext
  ? { context?: TRenderContext }
  : { context: TRenderContext });

/** Options for {@link ReactSurface.renderNode}: a lone node has no heading to draw. */
export type ReactRenderNodeOptions<TRenderContext = PrimitiveRenderContext> =
  Omit<ReactRenderOptions<TRenderContext>, 'heading'>;

/**
 * The options argument, optional only when omitting it is sound: a pack that
 * narrows the render context with a required member makes it mandatory.
 */
export type ReactRenderArgs<
  TRenderContext,
  TOptions extends ReactRenderNodeOptions<TRenderContext> =
    ReactRenderOptions<TRenderContext>,
> =
  Record<string, never> extends TRenderContext
    ? [options?: TOptions]
    : [options: TOptions];

/**
 * Renders a composition or node to a React tree.
 *
 * The one non-validating surface, deliberately. React is the interactive
 * target, where a partial render beats a thrown error. It renders the value it
 * is given, reading it as it draws; a host that wants the other behaviour
 * calls `validate` itself and renders the result's `composition`.
 */
export interface ReactSurface<
  TRenderContext = PrimitiveRenderContext,
  TNode extends PrimitiveNode = PrimitiveNode,
> {
  /** Always `false`: see the note above. */
  readonly validating: false;
  /** Renders a full composition to a React tree, bare unless `wrapper` is set. */
  render(
    composition: Composition<TNode>,
    ...args: ReactRenderArgs<TRenderContext>
  ): ReactNode;
  /** Renders a single primitive node to a React tree; a lone node has no heading to draw. */
  renderNode(
    node: TNode,
    ...args: ReactRenderArgs<
      TRenderContext,
      ReactRenderNodeOptions<TRenderContext>
    >
  ): ReactNode;
  /**
   * The runtime style adapter's live context for `root`: resolving a class
   * name writes its CSS to one `<style>` in `root`. Pass it as `context` to
   * style a render into a shadow root. Absent when the adapter has none.
   */
  readonly createLiveRenderContext?: (
    root: Document | ShadowRoot
  ) => TRenderContext;
}

const useIsomorphicLayoutEffect =
  typeof document === 'undefined' ? useEffect : useLayoutEffect;

const keys = new WeakMap<object, Map<string, string>>();
let nextKey = 0;

/** One key per `source` object and script, so either changing mounts a fresh section rather than rerunning scripts on reused DOM. */
const scriptedKey = (source: object, js: string): string => {
  const bySource = keys.get(source) ?? new Map<string, string>();
  keys.set(source, bySource);
  const key = bySource.get(js) ?? String(nextKey++);
  bySource.set(js, key);
  return key;
};

/** Sections whose scripts have run, so StrictMode's second effect pass skips them. */
const ran = new WeakSet<Element>();

/** Sources already warned about a script with no `wrapper`, so a re-render does not repeat it. */
const warned = new WeakSet<object>();

// A bundler substitutes `process.env.NODE_ENV` while leaving no `process` global, so read it directly.
const development = (() => {
  try {
    return process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
})();

/** Every key `value` reads, own or inherited, short of `Object.prototype`. */
const readableKeys = (value: object): PropertyKey[] => {
  const keys = new Set<PropertyKey>();
  for (
    let level: object | null = value;
    level !== null && level !== Object.prototype;
    level = Object.getPrototypeOf(level) as object | null
  ) {
    Reflect.ownKeys(level).forEach((key) => keys.add(key));
  }
  keys.delete('constructor');
  return [...keys];
};

/** `host` with each field it lacks read from `live`, or `live` when the render passed no context. */
const fillContext = <TRenderContext>(
  host: TRenderContext | undefined,
  live: TRenderContext | undefined
): TRenderContext | undefined => {
  if (host === undefined || live === undefined || typeof live !== 'object') {
    return host ?? live;
  }
  const source = live as object;
  return readableKeys(source).reduce((context, key) => {
    if (Object(context) === context && key in (context as object)) {
      return context;
    }
    const value: unknown = Reflect.get(source, key, source);
    return contextWith(
      context,
      key as string | symbol,
      typeof value === 'function' ? value.bind(source) : value
    );
  }, host);
};

const isStyled = (context: unknown): boolean =>
  typeof context === 'object' &&
  context !== null &&
  typeof (context as { resolveClassName?: unknown }).resolveClassName ===
    'function';

/** `section` with `js` run against its element once it mounts. The remount key sits on `section`, leaving sibling identity to the host. */
const ScriptedSection = ({
  section,
  source,
  js,
}: {
  section: ReactElement;
  source: object;
  js: string;
}): ReactNode => {
  const ref = useRef<HTMLElement>(null);
  const key = scriptedKey(source, js);
  useIsomorphicLayoutEffect(() => {
    const root = ref.current;
    if (root && !ran.has(root)) {
      ran.add(root);
      runEnhancementScript(js, root);
    }
  }, [key]);
  // React 19 types `ReactElement` props as `unknown`, which `cloneElement` will not extend with `ref`.
  return cloneElement(section as ReactElement<{ ref?: Ref<HTMLElement> }>, {
    key,
    ref,
  });
};

/**
 * Creates the `react` {@link RuntimeSurfaces} entry.
 *
 * @param enhancementDefinitions What `enhancements` ids resolve against.
 * @param defaultAriaLabel The `wrapper` fallback when the composition has
 * neither `meta.ariaLabel` nor a `title`; a `wrapper` object may override it.
 * @param styling The style adapter whose live context fills a browser
 * render's `context`, and the defaults a render's own options override.
 */
export const createReactSurface = <TRenderContext = PrimitiveRenderContext>(
  dispatcher: PrimitiveDispatcher<
    PrimitiveNode,
    RuntimePackTypes<TRenderContext>
  >,
  enhancementDefinitions: readonly EnhancementDefinition[] = [],
  defaultAriaLabel = 'View',
  { styleAdapter, defaults = {} }: ReactSurfaceStyling<TRenderContext> = {}
): ReactSurface<TRenderContext> => {
  const walk = createChildNodeWalker(dispatcher.definitions);
  let warnedUnwrapped = false;

  const renderWith = (
    composition: Composition,
    heading: boolean,
    options: ReactRenderNodeOptions<TRenderContext> | undefined,
    source: object = composition
  ): ReactNode => {
    const { wrapper = defaults.wrapper, enhancements } = options ?? {};
    const live =
      typeof document === 'undefined'
        ? undefined
        : styleAdapter?.createLiveRenderContext?.(document);
    // `{}` only ever runs when `context` was optional, which
    // `ReactRenderOptions` allows exactly when `{}` is a complete context.
    const hostContext =
      fillContext(options?.context, live) ?? ({} as TRenderContext);
    if (
      development &&
      !wrapper &&
      !warnedUnwrapped &&
      styleAdapter !== undefined &&
      isStyled(hostContext)
    ) {
      warnedUnwrapped = true;
      console.warn(
        'isomer: a styled pack rendered through `react` without `wrapper`; its styles scoped to `.isomer` do not apply. Pass `wrapper`, or set `react: { wrapper: true }` on the runtime'
      );
    }
    const { context, applied } = enhancements
      ? applyEnhancements(
          hostContext,
          composition.body,
          walk,
          enhancementDefinitions,
          enhancements
        )
      : { context: hostContext, applied: [] };
    const js = applied
      .flatMap(({ script }) => (script ? [scopeScript(script)] : []))
      .join('\n');
    const content = renderCompositionContent(composition, dispatcher, context, {
      heading,
    });
    if (!wrapper) {
      if (js && !warned.has(source)) {
        warned.add(source);
        console.warn(
          'isomer: enhancement scripts run against the wrapper section; render with `wrapper` to run them'
        );
      }
      return content;
    }
    const section = wrapCompositionContent(content, composition, {
      defaultAriaLabel,
      ...(wrapper === true ? {} : wrapper),
    });
    return js
      ? createElement(ScriptedSection, { section, source, js })
      : section;
  };

  return {
    validating: false,
    render: (composition, ...[options]) =>
      renderWith(composition, options?.heading ?? true, options),
    renderNode: (node, ...[options]) =>
      renderWith({ type: 'view', body: [node] }, false, options, node),
    ...(styleAdapter?.createLiveRenderContext
      ? {
          createLiveRenderContext: (root: Document | ShadowRoot) =>
            styleAdapter.createLiveRenderContext!(root),
        }
      : {}),
  };
};
