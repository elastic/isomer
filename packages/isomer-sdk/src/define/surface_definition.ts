/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AnySurfaceName,
  SurfaceName,
} from '../composition/body_node_base';
import type { PrimitiveNode } from '../composition/node';

import type {
  AnyPrimitiveDefinition,
  DefaultPackTypes,
  PackTypes,
  SurfaceEntry,
} from './primitive_module';

// A method signature, so a table entry may name its own node type.
/** Draws one node on an extension surface: an entry of a {@link SurfaceDefinition}'s `renderers`, or its `fallback`. */
export type SurfaceNodeRenderer<TName extends string, T extends PackTypes> = {
  render(
    node: PrimitiveNode,
    env: SurfaceEntry<T, TName>['env']
  ): SurfaceEntry<T, TName>['output'];
}['render'];

/**
 * How nodes render on a surface that is not built in: what the dispatcher's
 * `renderOn` reads for `name`. A runtime registers one with its surface.
 *
 * `renderOn` draws a node on it in this order:
 *
 * 1. Visibility: the node's allowlist names `name`, or `visibleAs`.
 * 2. `sanitize`; a `null` result renders nothing.
 * 3. The primitive's own `renderers[name]`, then `renderers[type]` here, then
 *    the primitive's `renderers[renderer]`.
 * 4. Otherwise `fallback`, or nothing.
 *
 * A container's children reach the same rules through `scope.renderOn(name, …)`.
 */
export interface SurfaceDefinition<
  TName extends string = string,
  T extends PackTypes = DefaultPackTypes,
> {
  /**
   * The surface's name, as a node's `surfaces` allowlist and `renderOn` name it.
   * A letter, then letters, digits, `_` or `-`; never a built-in surface name
   * or `native`.
   */
  readonly name: TName;
  /**
   * The primitive renderer to reuse when neither the primitive nor
   * `renderers` has one for this surface, as `snapshot` reuses `react`.
   * Inside it, `scope` renders children on this surface.
   */
  readonly renderer?: SurfaceName | (string & {});
  /**
   * Renderers by primitive `type`, supplied with the surface rather than on each
   * primitive, so a pack's main entry never imports what they need. A key no
   * pack defines makes the dispatcher throw `UNKNOWN_PRIMITIVE_TYPE`.
   */
  readonly renderers?: Readonly<Record<string, SurfaceNodeRenderer<TName, T>>>;
  /** Draws a node nothing else draws on this surface, with the same env a renderer gets. */
  readonly fallback?: SurfaceNodeRenderer<TName, T>;
  /**
   * Also visible wherever a node's allowlist names this built-in surface, so a
   * composition written before the surface existed loses no node on it.
   */
  readonly visibleAs?: SurfaceName;
}

/** {@link SurfaceDefinition} with its name and env erased, as an inventory holds it. */
export type AnySurfaceDefinition = SurfaceDefinition<AnySurfaceName, PackTypes>;

/** `record[key]` when `record` holds it as its own, so a name such as `toString` reads nothing inherited. */
const ownEntry = (
  record: object | undefined,
  key: string | undefined
): unknown =>
  record !== undefined && key !== undefined && Object.hasOwn(record, key)
    ? (record as Record<string, unknown>)[key]
    : undefined;

/** The renderer `surface` draws a node of `type` with, short of its `fallback`, in the order {@link SurfaceDefinition} documents. */
export const surfaceRendererOf = (
  { type, renderers }: Pick<AnyPrimitiveDefinition, 'type' | 'renderers'>,
  surface: AnySurfaceDefinition
): unknown =>
  ownEntry(renderers, surface.name) ??
  ownEntry(surface.renderers, type) ??
  ownEntry(renderers, surface.renderer);

/**
 * How `surface` draws a node of `definition`'s type: `native` through a
 * renderer, `fallback` through only its `fallback`, `undefined` when nothing
 * draws it.
 */
export const surfaceSupportOf = (
  definition: Pick<AnyPrimitiveDefinition, 'type' | 'renderers'>,
  surface: AnySurfaceDefinition
): 'native' | 'fallback' | undefined =>
  surfaceRendererOf(definition, surface) !== undefined
    ? 'native'
    : surface.fallback === undefined
      ? undefined
      : 'fallback';
