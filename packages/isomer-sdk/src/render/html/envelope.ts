/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  type ChildNodeWalker,
  createChildNodeWalker,
} from '../../composition/body_node_base';
import type { Composition } from '../../composition/composition';
import type { RenderTheme } from '../../composition/named_color';
import type { ValidationError } from '../../composition/validation_error';
import type {
  AnyPrimitiveDefinition,
  PrimitiveNode,
  PrimitiveStyleCollectionContext,
  PrimitiveStyleCollector,
  StyledRenderContext,
} from '../../define/primitive_module';
import {
  EMBEDDED_SCRIPT_ATTRIBUTE,
  resolveEnhancements,
  scopeScript,
} from '../../pack/enhancements';
import {
  type CheckedValidationResult,
  compositionToRender,
  createCompositionValidator,
  enforceValidationMode,
  type ValidationErrorMode,
} from '../../validate/validation';
import { withAnchors } from '../anchors';
import { contextWith } from '../context_view';
import { withLayoutWidth } from '../layout_width';
import { byteLength, type PayloadMeasurement } from '../payload';
import {
  type ReactContentDispatcher,
  renderCompositionContent,
  wrapCompositionContent,
} from '../react/content';

import { embedJs } from './embed_script';
import {
  embedScript,
  type EnhancementDefinition,
  enhancementScript,
} from './enhancements';

/** Knobs for the HTML surface. Every field defaults, so `{}` is valid. */
export interface HTMLRenderOptions {
  /** Overrides {@link Composition.theme}; `auto` when neither is set. */
  theme?: RenderTheme;
  /** Drops whitespace between tags that spans a line break, leaving `<pre>`, `<script>`, `<style>`, and `<textarea>` content intact. Defaults to `true`. */
  minify?: boolean;
  /** Adds the `fluid` wrapper class and reaches the pack as {@link PrimitiveStyleCollectionContext.fluid}; the adapter decides what it changes. */
  fluid?: boolean;
  /** Adds the `framed` wrapper class the adapter styles as a frame. Defaults to `true`. */
  framed?: boolean;
  /**
   * Renders the composition's title and subtitle. Defaults to `true`. Set
   * `false` when the embedding host already shows the title itself — the title
   * still backs the wrapper's `aria-label`.
   */
  heading?: boolean;
  /**
   * The width the host lays the content out in, in pixels. Each node is told
   * it (`layoutWidthOf`), so a primitive that sizes itself by width,
   * such as a grid of panels, lays out for it. Absent: nodes are told none.
   */
  width?: number;
  /** Whether the collected CSS is inlined as a `<style>` element. Defaults to `'inline'`. */
  css?: 'inline' | 'separate';
  /**
   * Who runs the enhancement script. Defaults to `'embedded'`: `html` carries
   * a `<script>` that finds its own `.isomer` section when the page parses it.
   *
   * `'embedded'` never runs inside a shadow root, or anywhere the host inserts
   * `html` itself (`innerHTML`, a React tree). Use `'host'` there: `html`
   * carries no `<script>`, and the host calls `runEnhancementScript(js,
   * section)` after inserting it.
   */
  scripts?: 'embedded' | 'host';
  /** Defaults to collecting into {@link HTMLRenderResult.validationErrors}; `'throw'` raises instead. Input the budget or the schema refused raises in either mode. */
  onValidationError?: ValidationErrorMode;
  /**
   * Opt-in by {@link EnhancementDefinition.id}, or `true` for every
   * enhancement the loaded packs declare. One whose content gate does not
   * match the body is dropped. Defaults to none: only the host knows whether
   * it runs scripts.
   */
  enhancements?: readonly string[] | true;
  /** `true` renders node anchors whether or not an enhancement asks for them, e.g. for tests. `false` cannot turn off anchors an enhancement needs. */
  anchors?: boolean;
  /**
   * Resolves `light-dark(…)` in the stylesheet to one scheme's value. A browser
   * resolves it itself; an image is one static frame, so the `snapshot` surface sets
   * it. Also reaches renderers as `context.scheme`, defaulting to a non-`auto` `theme`,
   * so a chart drawn on the server picks that scheme's colours.
   */
  scheme?: 'light' | 'dark';
}

/**
 * One rendered HTML payload.
 *
 * `body` is the primitive markup alone; `html` adds the wrapper element, on
 * the default `css: 'inline'` a `<style>`, and on the default
 * `scripts: 'embedded'` a `<script>`. `css` and `js` are populated either way.
 * `validationErrors` are the messages that survived
 * {@link HTMLRenderOptions.onValidationError}.
 */
export interface HTMLRenderResult {
  html: string;
  css: string;
  /**
   * The adapter's script, then each enhancement's, as one function body over
   * `root`, or `''`. Under `scripts: 'embedded'` the `<script>` in `html`
   * wraps the same body; under `'host'` the host runs it with
   * `runEnhancementScript`. It is never a complete script on its own.
   */
  js: string;
  body: string;
  measurement: PayloadMeasurement;
  validationErrors: ValidationError[];
}

/**
 * A pack's HTML entry point: the React renderer plus the style pass that runs
 * ahead of it.
 */
export interface HTMLRenderDispatcher<
  TNode extends PrimitiveNode,
  TCollector extends PrimitiveStyleCollector = PrimitiveStyleCollector,
  TContext = StyledRenderContext,
> extends ReactContentDispatcher<TNode, TContext> {
  /** The whole composition's inventory: a child walker built from one pack's definitions cannot descend into another pack's container. */
  readonly definitions: readonly AnyPrimitiveDefinition[];
  /** One node's style pass, driven by {@link HTMLStyleAdapter.collectCompositionStyles} rather than called by the sdk. */
  collectStyles(
    node: TNode,
    collector: TCollector,
    context: PrimitiveStyleCollectionContext
  ): void;
}

/**
 * The composition's child walker and the enhancements every loaded pack
 * declared. Threaded into the style adapter so content-gating can see a
 * table nested inside a container from another package.
 */
export interface HTMLEnhancementScope {
  walk: ChildNodeWalker;
  definitions: readonly EnhancementDefinition[];
}

/**
 * How a pack turns its nodes into CSS. Optional overall — without an adapter
 * the render still produces markup, just with no class names and an empty
 * `TContext`.
 */
export interface HTMLStyleAdapter<
  TNode extends PrimitiveNode = PrimitiveNode,
  TCollector extends PrimitiveStyleCollector = PrimitiveStyleCollector,
  TContext = StyledRenderContext,
> {
  /**
   * Names the collector shape {@link HTMLStyleAdapter.createCollector} returns, so a runtime can
   * reject a pack whose `collectStyles` hooks were written against a different one.
   */
  styleCollector?: string;
  /** One collector per render, shared by every other hook here and by both render passes. */
  createCollector(options: HTMLRenderOptions): TCollector;
  /**
   * Settles options that depend on the composition, before anything reads them.
   *
   * Needed by an adapter whose look is chosen per render: deciding `framed`
   * from the body has to happen before the wrapper class is written, not while
   * CSS is collected.
   */
  resolveOptions?(
    composition: Composition<TNode>,
    options: HTMLRenderOptions
  ): HTMLRenderOptions;
  /**
   * The `.isomer` / `.isomer.framed` / `.isomer.fluid` rules around a rendered composition.
   * Named for the wrapper rather than the frame, which the sdk reserves for the
   * document a snapshot is drawn inside.
   */
  collectWrapperStyles?(
    collector: TCollector,
    options: HTMLRenderOptions
  ): void;
  /** Walks the body into the collector, usually through {@link HTMLRenderDispatcher.collectStyles}. Runs before any markup exists. */
  collectCompositionStyles?(
    composition: Composition<TNode>,
    dispatcher: HTMLRenderDispatcher<TNode, TCollector, TContext>,
    collector: TCollector,
    context: PrimitiveStyleCollectionContext,
    options: HTMLRenderOptions,
    scope: HTMLEnhancementScope
  ): void;
  /** Runs once the collection pass has rendered the body, for styles only a renderer can discover. That markup is discarded. */
  collectAfterRender?(
    composition: Composition<TNode>,
    collector: TCollector,
    options: HTMLRenderOptions
  ): void;
  /**
   * Builds the render context handed to every `react` renderer. Called once
   * per pass, so an adapter that behaves differently while collecting returns
   * a different context then. Must be complete, because `TContext` is the
   * pack's own type. The sdk never writes to it: whether renderers anchor
   * is the surface's decision, whatever the context's `anchors` says.
   */
  createRenderContext(
    collector: TCollector,
    options: HTMLRenderOptions
  ): TContext;
  /**
   * The render context for live React renders into `root`: resolving a class
   * name writes its CSS to a `<style>` in `root`, which grows as renders
   * resolve more. The runtime's `react` surface uses it in the browser for
   * every field a render's own `context` leaves out. Renders into the same
   * root should share one stylesheet.
   */
  createLiveRenderContext?(root: Document | ShadowRoot): TContext;
  /** The collected CSS as text, with no `<style>` wrapper; the sdk adds one when `css` is `'inline'`. */
  renderStyles(collector: TCollector, options: HTMLRenderOptions): string;
  /**
   * Added to the render's one script, ahead of the enhancements'. A function body with `root` in scope, under the same
   * rules as {@link EnhancementDefinition.script}.
   */
  getScriptText?(
    composition: Composition<TNode>,
    options: HTMLRenderOptions,
    scope: HTMLEnhancementScope
  ): string;
}

/** What {@link renderHTMLWithDispatcher} needs beyond the composition. */
export interface HTMLDispatcherRenderOptions<
  TNode extends PrimitiveNode,
  TCollector extends PrimitiveStyleCollector = PrimitiveStyleCollector,
  TContext = StyledRenderContext,
> {
  dispatcher: HTMLRenderDispatcher<TNode, TCollector, TContext>;
  /** Runs once before rendering, which draws the composition it returns; {@link HTMLRenderOptions.onValidationError} decides what becomes of its errors. Defaults to `createCompositionValidator(dispatcher.definitions)`. */
  validate?: (
    composition: Composition<TNode>
  ) => CheckedValidationResult<TNode>;
  options?: HTMLRenderOptions;
  /** Used only when the composition has neither `meta.ariaLabel` nor a `title`. Defaults to `'Composition'`. */
  defaultAriaLabel?: string;
  styleAdapter?: HTMLStyleAdapter<TNode, TCollector, TContext>;
  /**
   * Progressive enhancements declared by the packs this render was composed
   * from. The render resolves {@link HTMLRenderOptions.enhancements} against
   * them once, hands every renderer the set as `context.enhancements`, and
   * emits each resolved one's script.
   */
  enhancementDefinitions?: readonly EnhancementDefinition[];
}

/** What {@link collectHTMLStyles} runs a style adapter's hooks over. */
export interface HTMLStyleCollectionOptions<
  TNode extends PrimitiveNode,
  TCollector extends PrimitiveStyleCollector = PrimitiveStyleCollector,
  TContext = StyledRenderContext,
> {
  dispatcher: HTMLRenderDispatcher<TNode, TCollector, TContext>;
  /** Without one, nothing is collected: the context is `{}` and the CSS `''`. */
  styleAdapter?: HTMLStyleAdapter<TNode, TCollector, TContext> | undefined;
  /** Already settled by {@link HTMLStyleAdapter.resolveOptions}. */
  options: HTMLRenderOptions;
  /** Every composition the one stylesheet serves, such as a deck's pages. */
  compositions: readonly Composition<TNode>[];
  /**
   * Handed to {@link HTMLStyleAdapter.collectCompositionStyles}. Its `definitions`
   * are the enhancements an adapter may collect styles for; `[]` for none.
   */
  scope: HTMLEnhancementScope;
  /** Draws the collection pass from the context it is given. Its markup is discarded. */
  render: (context: TContext) => ReactNode;
  /** Renders the collection pass with node anchors on. Defaults to `false`. */
  anchors?: boolean;
}

/** A collected stylesheet and the render context that resolves against it. */
export interface HTMLStyleCollection<TContext = StyledRenderContext> {
  context: TContext;
  css: string;
}

/**
 * Runs a style adapter's collection pass: wrapper and composition styles, a discarded
 * render, then {@link HTMLStyleAdapter.collectAfterRender}. Class names are
 * collected as a side effect of rendering, so `render` must be free of side
 * effects, and the final render must draw what it drew.
 */
export const collectHTMLStyles = <
  TNode extends PrimitiveNode,
  TCollector extends PrimitiveStyleCollector = PrimitiveStyleCollector,
  TContext = StyledRenderContext,
>({
  dispatcher,
  styleAdapter,
  options,
  compositions,
  scope,
  render,
  anchors = false,
}: HTMLStyleCollectionOptions<
  TNode,
  TCollector,
  TContext
>): HTMLStyleCollection<TContext> => {
  if (!styleAdapter) {
    // No adapter means no class names and no css vars to resolve.
    return { context: {} as TContext, css: '' };
  }
  const collector = styleAdapter.createCollector(options);
  styleAdapter.collectWrapperStyles?.(collector, options);
  for (const composition of compositions) {
    styleAdapter.collectCompositionStyles?.(
      composition,
      dispatcher,
      collector,
      { fluid: Boolean(options.fluid) },
      options,
      scope
    );
  }
  const collecting = styleAdapter.createRenderContext(collector, options);
  withAnchors(anchors, () =>
    renderToStaticMarkup(createElement(() => render(collecting)))
  );
  for (const composition of compositions) {
    styleAdapter.collectAfterRender?.(composition, collector, options);
  }
  return {
    context: styleAdapter.createRenderContext(collector, options),
    css: styleAdapter.renderStyles(collector, options),
  };
};

/**
 * Renders a composition to standalone HTML: the wrapper element, the pack's
 * markup, and its CSS either inlined or returned separately.
 *
 * Runs the pack twice when a style adapter is present — once to collect
 * styles, once with the render context those styles produced — so a
 * `renderReact` implementation must be free of side effects.
 */
export const renderHTMLWithDispatcher = <
  TNode extends PrimitiveNode,
  TCollector extends PrimitiveStyleCollector = PrimitiveStyleCollector,
  TContext = StyledRenderContext,
>(
  input: Composition<TNode>,
  {
    dispatcher,
    validate = createCompositionValidator<TNode>(dispatcher.definitions),
    options: rawOptions = {},
    defaultAriaLabel = 'Composition',
    styleAdapter,
    enhancementDefinitions = [],
  }: HTMLDispatcherRenderOptions<TNode, TCollector, TContext>
): HTMLRenderResult => {
  const validation = validate(input);
  const composition = compositionToRender(validation);
  // Resolved before the validation mode is read, so an adapter can derive
  // `onValidationError`.
  const options =
    styleAdapter?.resolveOptions?.(composition, rawOptions) ?? rawOptions;
  enforceValidationMode(validation, options.onValidationError);
  const framed = options.framed ?? true;
  const heading = options.heading ?? true;
  const theme = options.theme ?? composition.theme ?? 'auto';
  const cssMode = options.css ?? 'inline';
  const scriptsMode = options.scripts ?? 'embedded';
  const enhancementScope: HTMLEnhancementScope = {
    walk: createChildNodeWalker(dispatcher.definitions),
    definitions: enhancementDefinitions,
  };
  const applied = resolveEnhancements(
    composition.body,
    enhancementScope.walk,
    enhancementDefinitions,
    options.enhancements ?? []
  );
  const enhancements: ReadonlySet<string> = new Set(
    applied.map(({ id }) => id)
  );
  const anchors =
    options.anchors === true || applied.some(({ anchors }) => anchors);
  // Absent for `auto`, so browser drawing keeps reading the scheme from CSS.
  const scheme = options.scheme ?? (theme === 'auto' ? undefined : theme);
  const enhanced = (context: TContext): TContext => {
    const withEnhancements = contextWith(context, 'enhancements', enhancements);
    const view =
      scheme === undefined
        ? withEnhancements
        : contextWith(withEnhancements, 'scheme', scheme);
    return options.width === undefined
      ? view
      : withLayoutWidth(view, options.width);
  };

  const draw = (context: TContext): ReactNode =>
    renderCompositionContent(composition, dispatcher, enhanced(context), {
      heading,
    });
  const { context: collected, css: cssText } = collectHTMLStyles({
    dispatcher,
    styleAdapter,
    options,
    compositions: [composition],
    scope: enhancementScope,
    render: draw,
    anchors,
  });
  const adapterScriptText =
    styleAdapter?.getScriptText?.(composition, options, enhancementScope) ?? '';
  const js = [
    adapterScriptText && scopeScript(adapterScriptText),
    enhancementScript(applied),
  ]
    .filter(Boolean)
    .join('\n');
  const embeddedScript =
    js && scriptsMode === 'embedded' ? embedScript(js) : '';
  const body = withAnchors(anchors, () =>
    renderToStaticMarkup(createElement(() => draw(collected)))
  );
  const inlineCss = cssMode === 'inline' ? embedCss(cssText) : '';
  const inlineJs = embeddedScript ? embedJs(embeddedScript) : '';
  const raw = renderToStaticMarkup(
    createElement(RenderedHtmlView<TNode>, {
      composition,
      theme,
      fluid: Boolean(options.fluid),
      framed,
      styleText: inlineCss || undefined,
      scriptText: inlineJs || undefined,
      defaultAriaLabel,
      body,
    })
  );
  const html = options.minify === false ? raw : minifyHtml(raw);

  // Inline payloads are measured as emitted, escapes included.
  const inlineCssBytes = byteLength(inlineCss);
  const inlineJsBytes = byteLength(inlineJs);
  const separateCssBytes = cssMode === 'inline' ? 0 : byteLength(cssText);
  const separateJsBytes = embeddedScript ? 0 : byteLength(js);

  return {
    html,
    css: cssText,
    js,
    body,
    measurement: {
      html: byteLength(html) - inlineCssBytes - inlineJsBytes,
      css: inlineCssBytes + separateCssBytes,
      js: inlineJsBytes + separateJsBytes,
      total: byteLength(html) + separateCssBytes + separateJsBytes,
    },
    validationErrors: validation.errors,
  };
};

interface RenderedHtmlViewProps<TNode extends PrimitiveNode> {
  composition: Composition<TNode>;
  theme: RenderTheme;
  fluid: boolean;
  framed: boolean;
  styleText?: string | undefined;
  scriptText?: string | undefined;
  defaultAriaLabel: string;
  body: string;
}

// Only `</style` ends a `<style>`. `\/` is a CSS escape for `/`, so a string
// holding it keeps its value.
const embedCss = (css: string): string => css.replace(/<\/(?=style)/gi, '<\\/');

const RenderedHtmlView = <TNode extends PrimitiveNode>({
  composition,
  theme,
  fluid,
  framed,
  styleText,
  scriptText,
  defaultAriaLabel,
  body,
}: RenderedHtmlViewProps<TNode>): ReactNode =>
  wrapCompositionContent(
    createElement(
      Fragment,
      null,
      styleText
        ? createElement('style', {
            key: 'style',
            dangerouslySetInnerHTML: { __html: styleText },
          })
        : null,
      createElement('div', {
        key: 'body',
        dangerouslySetInnerHTML: { __html: body },
      }),
      scriptText
        ? createElement('script', {
            key: 'script',
            [EMBEDDED_SCRIPT_ATTRIBUTE]: '',
            dangerouslySetInnerHTML: { __html: scriptText },
          })
        : null
    ),
    composition,
    { framed, fluid, theme, defaultAriaLabel }
  );

// Whitespace inside `pre`, `script`, `style`, and `textarea` is content, so
// those elements match whole and pass through. Elsewhere whitespace spanning
// a line break collapses to the single space it renders as.
const MINIFY_RE =
  /<(pre|script|style|textarea)[\s>][\s\S]*?(?:<\/\1\s*>|$)|(?<=>)\s+(?=<)/gi;

const minifyHtml = (value: string): string =>
  value
    .replace(MINIFY_RE, (match, element: string | undefined) =>
      element || !match.includes('\n') ? match : ' '
    )
    .trim();
