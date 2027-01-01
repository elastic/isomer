/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType } from 'react';

import type { Composition, PrimitiveNode, SurfaceName } from '../composition';
import type { Frame, PrimitiveIcon, StyledRenderContext } from '../define';
import type { AnyPrimitivePack, PrimitivePack } from '../pack';

/**
 * What a Studio config's `runtime` is, structurally, so a config types without `@elastic/isomer-runtime`
 * or `@elastic/isomer-studio` installed. What `createIsomerRuntime` returns satisfies it.
 */
export interface StudioConfigRuntime {
  readonly packs: readonly AnyPrimitivePack[];
  readonly surfaces: {
    readonly [Surface in SurfaceName | 'html']: Surface extends 'snapshot'
      ? object | undefined
      : object;
  };
}

export type StudioTheme = 'light' | 'dark';

/** A CSS module path, such as `@elastic/charts/theme_only_light.css` or `./preview.css`, one per color mode, or CSS text as `{ css }`. */
export type StudioStylesheetFile =
  string | Readonly<Record<StudioTheme, string>> | { readonly css: string };

/** Wraps example nodes in a composition the runtime's frame accepts. */
export type StudioCompose = (
  nodes: readonly PrimitiveNode[],
  options: { theme: StudioTheme }
) => Composition;

/** `fit` scales content down to its container, never up; a number is a fixed scale. */
export type PreviewZoom = 'fit' | number;

/** Writes compositions as one PDF on the host, a page each, drawn like the Studio's PNGs. */
export type RenderPdf = (
  compositions: readonly Composition[],
  options?: { title?: string | undefined; signal?: AbortSignal | undefined }
) => Promise<Blob>;

export type StudioPreviewProps = (
  | { nodes: readonly PrimitiveNode[]; composition?: never }
  | { composition: Composition; nodes?: never }
) & {
  /** Defaults to `fit`. */
  zoom?: PreviewZoom | undefined;
  /** With `fit`, also scales down to this height. */
  maxHeight?: number | undefined;
  /** `false` leaves out the composition's leading title, as a slide on its own wants. Defaults to `true`. */
  heading?: boolean | undefined;
  /** Enhancement ids passed to the React surface, such as the slides pack's `SLIDE_BUILDS`. */
  enhancements?: readonly string[] | undefined;
  /** Called with the shadow root after each render commits, for a host step such as `showSlideBuild`. Never called on the `html` fallback. */
  onCommit?: ((root: ShadowRoot) => void) | undefined;
};

/** A surface an app can show: one of the runtime's, or `png`, the host's rasterized snapshot. */
export type StudioAppSurface = SurfaceName | 'html' | 'png';

export interface StudioSurfaceProps {
  composition: Composition;
  surface: StudioAppSurface;
  /** `source` shows what the surface produced, as text. Defaults to `render`. */
  view?: 'render' | 'source' | undefined;
  /** Scales the `react`, `html`, `snapshot` and `png` renders. Defaults to `fit`. */
  zoom?: PreviewZoom | undefined;
  /** `false` leaves out the composition's leading title. Defaults to `true`. */
  heading?: boolean | undefined;
}

/** What the Studio hands an app's page. */
export interface StudioAppProps<TRuntime = StudioConfigRuntime> {
  /** Renders pack output in a shadow root, isolated from the app's and the Studio's styles. `nodes` go through the config's `compose`. */
  Preview: ComponentType<StudioPreviewProps>;
  runtime: TRuntime;
  theme: StudioTheme;
  /** The part of the hash after `#/app/<id>/`, which may contain slashes. */
  path: string;
  navigate: (path: string) => void;
  /** Renders a finished composition on one surface, with what it reported, as the Studio's own previews do. */
  Surface: ComponentType<StudioSurfaceProps>;
  /** The surfaces `Surface` can show, in display order, with their labels; `png` only when the host rasterizes. */
  surfaces: readonly { id: StudioAppSurface; label: string }[];
  /** Present when the host can write PDFs, as `dev` does. */
  renderPdf?: RenderPdf | undefined;
}

/** A nav row under an app, listed without loading it. */
export interface StudioAppPage {
  /** The page's `path` under `#/app/<id>/`, one or more segments; the page is active for it and every path below it. */
  path: string;
  title: string;
  /** Pages with the same `section` are listed under it, in order of first appearance. */
  section?: string | undefined;
}

/** A page of the Studio that demonstrates the pack, under `#/app/<id>/`. */
export interface StudioApp<TRuntime = StudioConfigRuntime> {
  /** A URL-safe hash segment, unique within the config: `/^[a-z][a-z0-9-]*$/`. */
  id: string;
  title: string;
  /** One line on what the app shows, on the Home page's tile and its Loaded panel. */
  description?: string | undefined;
  icon?: PrimitiveIcon | undefined;
  /** A module whose default export is the app's page. Node never calls it, so server-only code stays out of it. */
  load: () => Promise<{ default: ComponentType<StudioAppProps<TRuntime>> }>;
  pages?: readonly StudioAppPage[] | undefined;
}

/** A {@link Frame} of any theme, as a preset lists it: the Studio gives each frame the theme keys the others read. */
export type StudioPresetFrame = Omit<Frame<unknown>, 'wrap'> &
  Pick<Frame<never>, 'wrap'>;

/**
 * What a config's `runtime` function is handed: every preset's packs and frames, in preset order.
 * `TTheme` is the theme the config's runtime reads, which the Studio gives each frame by sharing the others' theme keys.
 */
export interface StudioRuntimeInputs<TTheme = never> {
  readonly packs: readonly PrimitivePack<TTheme>[];
  /** Absent when no preset brings a frame. */
  readonly frames?: Readonly<Record<string, Frame<TTheme>>>;
  /** The first preset's first frame; absent when no preset brings a frame. */
  readonly defaultFrame?: string;
}

/**
 * A package's part of a Studio config, such as a pack's packs, frames and previews, listed in
 * {@link StudioConfig.presets} beside others. Types it with only the SDK installed.
 */
export interface StudioPreset<TRuntime = StudioConfigRuntime> {
  /** Names the preset in the Studio's problems. */
  name: string;
  /** What the Studio builds the runtime from when the config gives none, or hands the config's `runtime` function, in preset order. */
  packs?: readonly AnyPrimitivePack[] | undefined;
  /** Frames for that runtime; the first preset's first frame is its `defaultFrame`. */
  frames?: Readonly<Record<string, StudioPresetFrame>> | undefined;
  /** Joined, in preset order, before the config's own. */
  stylesheet?: (() => string) | undefined;
  /** Joined, in preset order, before the config's own. */
  stylesheetFiles?: readonly StudioStylesheetFile[] | undefined;
  /**
   * The fields to set on the React preview's context, in preset order, after the config's `createReactContext` or the
   * runtime's live context. The Studio sets them over that context without copying it, so its methods and getters stay.
   */
  reactContext?:
    | ((
        context: StyledRenderContext,
        options: { root: ShadowRoot; theme: StudioTheme }
      ) => Readonly<Record<string, unknown>>)
    | undefined;
  /** As {@link StudioConfig.previewExample}, for the nodes it knows; `undefined` leaves a node to the next preset. */
  previewExample?:
    ((node: PrimitiveNode) => Composition | undefined) | undefined;
  /** As {@link StudioConfig.snapshotFrame}; the first preset that names a frame wins. */
  snapshotFrame?:
    ((composition: Composition) => string | undefined) | undefined;
  /** Joined, in preset order, unless the config lists its own. */
  featured?: readonly string[] | undefined;
  /** Joined, in preset order, before the config's own. */
  apps?: readonly StudioApp<TRuntime>[] | undefined;
}

/**
 * What a pack hands `isomer-studio`, as its config file's default export or its `studioConfig` export.
 * Types a config with only the SDK installed: `export default { ... } satisfies StudioConfig`.
 * `TTheme` types the frames a `runtime` function is handed.
 */
export interface StudioConfig<TRuntime = StudioConfigRuntime, TTheme = never> {
  /**
   * Replaces the header, the page title, and the `check` report name, which are `Isomer Studio`.
   * A pack's name belongs in the nav.
   */
  title?: string | undefined;
  /**
   * Without it, the Studio builds one from the presets' packs and frames. A function builds it from them
   * itself, so a config adds its own packs, frames or options to the presets'. A runtime object replaces them.
   */
  runtime?:
    TRuntime | ((inputs: StudioRuntimeInputs<TTheme>) => TRuntime) | undefined;
  /** Packages' parts of the config, merged in order; the config's own fields win where they conflict. */
  presets?: readonly (StudioPreset<TRuntime> | StudioPreset)[] | undefined;
  /**
   * Host styling for the React surface inside a shadow root, called again when the color mode changes. Without it, the runtime's
   * `react.createLiveRenderContext` styles it; without either, or `stylesheet`, the React preview falls back to the `html` surface.
   */
  createReactContext?:
    | ((
        root: ShadowRoot,
        options: { theme: StudioTheme }
      ) => StyledRenderContext)
    | undefined;
  /** The CSS the React surface needs, adopted into its shadow root before `createReactContext` runs. Called once per config. */
  stylesheet?: (() => string) | undefined;
  /**
   * CSS files the previews need, such as a chart library's, as module paths resolved from the config. Node reads them;
   * the browser adopts the color mode's into each React, HTML and Snapshot preview, before `stylesheet`, and into the page.
   */
  stylesheetFiles?: readonly StudioStylesheetFile[] | undefined;
  /** Defaults to `{ type: 'composition', body: nodes, theme }`. Return a node that is already a valid root as is. Wins over `previewExample`. */
  compose?: StudioCompose | undefined;
  /** The composition one node is shown in on its own; the Studio adds the theme, and puts several nodes in a `composition`. */
  previewExample?: ((node: PrimitiveNode) => Composition) | undefined;
  /** Pages listed under the app in the nav. */
  apps?: readonly StudioApp<TRuntime>[] | undefined;
  /** The runtime frame a composition's `snapshot` preview and PNG are drawn in; `undefined` keeps the runtime's `defaultFrame`. A PDF draws every page in its first page's. */
  snapshotFrame?:
    ((composition: Composition) => string | undefined) | undefined;
  /** `false` turns off host PNGs and PDFs, so takumi and `imageFonts` never load; the `snapshot` surface's markup stays. */
  images?: boolean | undefined;
  /**
   * A module path, relative to the config, whose default export lists the takumi `FontLoader`s PNGs and PDFs are drawn with.
   * Node imports it and the browser never does, so it may read files. Without it, PNGs use takumi's built-in face and PDFs can't draw text.
   */
  imageFonts?: string | undefined;
  /** Primitive `type`s the Home page features, in this order. Without it, Home picks six at random on each load. */
  featured?: readonly string[] | undefined;
}
