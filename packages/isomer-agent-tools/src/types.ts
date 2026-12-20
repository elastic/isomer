/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Composition,
  ParsedComposition,
  PrimitiveCatalogEntry,
  PrimitiveGroup,
  PrimitiveNode,
  RenderTheme,
  ValidationResult,
} from '@elastic/isomer-sdk';
import type {
  AuthoringProfileId,
  AuthoringViewSummary,
} from '@elastic/isomer-sdk/author';
import type { output, ZodObject } from 'zod';

/** One block of a tool's answer. */
export type IsomerToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: `image/${string}` }
  | {
      type: 'resource';
      resource: { uri: string; mimeType: string; blob: string };
    };

/** A tool's answer, shaped like an MCP `CallToolResult`. `isError` marks a call the model cannot use as-is; `_meta` reaches an MCP App's view but not the model. */
export interface IsomerToolResult {
  content: IsomerToolContent[];
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

/** A transport-neutral agent tool. */
export interface IsomerTool<TInput extends ZodObject = ZodObject> {
  name: string;
  title: string;
  description: string;
  inputSchema: TInput;
  /** The tool's own `_meta`, such as an MCP App's `isomerAppToolMeta()`; register it with the tool. */
  _meta?: Record<string, unknown>;
  handler(input: output<TInput>): Promise<IsomerToolResult>;
}

/** Text an agent or host reads by URI, such as an MCP resource. `read` is live, so registered views stay current. `_meta` belongs on the read contents. */
export interface IsomerResource {
  name: string;
  uri: string;
  title: string;
  description: string;
  mimeType: 'text/markdown' | 'application/json' | 'text/html;profile=mcp-app';
  _meta?: Record<string, unknown>;
  read(): string;
}

/** A message an agent starts from, such as an MCP prompt or a system message. */
export interface IsomerPrompt<TArgs extends ZodObject = ZodObject> {
  name: string;
  title: string;
  description: string;
  argsSchema: TArgs;
  build(args: output<TArgs>): string;
}

/** The formats `isomer_render` takes from the runtime's own surfaces. */
export type IsomerToolsRuntimeFormat = 'text' | 'markdown' | 'html' | 'slack';

/** The part of `IsomerRuntime` the tools use. An `IsomerRuntime` or a `CoreIsomerRuntime` satisfies it. */
export interface IsomerToolsRuntime<THostContext = unknown> {
  getAuthoringContext(): {
    schema: Record<string, unknown>;
    primitives: readonly PrimitiveCatalogEntry[];
    groups: readonly PrimitiveGroup[];
    views: readonly AuthoringViewSummary[];
    describePrimitives(types: readonly string[]): {
      primitives: readonly PrimitiveCatalogEntry[];
      schema: Record<string, unknown>;
    };
  };
  parse(value: unknown): ParsedComposition;
  /** `composition` is the copy the result describes, and `undefined` only when the input budget refused it. */
  validate(
    composition: Composition
  ): ValidationResult & { composition: Composition | undefined };
  surfaces: {
    text: {
      render(composition: Composition, options?: { heading?: boolean }): string;
    };
    markdown: {
      render(composition: Composition, options?: { heading?: boolean }): string;
    };
    /** Absent on a core runtime, which `isomer_render` then does not offer as a format. */
    html?: {
      render(
        composition: Composition,
        options?: {
          theme?: RenderTheme;
          css?: 'inline';
          heading?: boolean;
          enhancements?: true;
        }
      ): { html: string };
    };
    slack: {
      render(composition: Composition, options?: { heading?: boolean }): object;
    };
  };
  viewRegistry: {
    list(): readonly AuthoringViewSummary[];
    request(
      id: string,
      context: THostContext,
      input?: Record<string, unknown>
    ): Promise<{ composition: Composition }>;
  };
}

/** A body rule the runtime does not enforce on every surface. An SDK `Frame` satisfies this. */
export interface IsomerToolsFrame {
  validateBody?(body: readonly PrimitiveNode[]): readonly string[];
}

/**
 * A format the host renders itself, such as a rasterizer's PNG. An `image/*` type answers as an
 * image block; any other answers as text when `render` resolves to a string, else as an embedded
 * resource.
 */
export interface IsomerToolsFormat {
  mimeType: string;
  /** Receives the copy validation checked. */
  render(
    composition: Composition,
    options: { theme?: RenderTheme }
  ): Promise<Uint8Array | string>;
}

/** Options for {@link createIsomerTools}, less `hostContext`. */
export interface IsomerToolsBaseOptions<THostContext = unknown> {
  runtime: IsomerToolsRuntime<THostContext>;
  /** Prose the authoring guide opens with. */
  guide?: string | undefined;
  /** The guide's `## Rules`, one bullet each. */
  rules?: readonly string[] | undefined;
  /** Host compositions for the guide's `## Examples`, trimmed to the profile's budget. */
  examples?: readonly unknown[] | undefined;
  /** Defaults to `'compose-from-primitives'`. */
  profile?: AuthoringProfileId | undefined;
  /** Checked against every composition's body alongside runtime validation. */
  frame?: IsomerToolsFrame | undefined;
  /** Formats `isomer_render` offers beside the runtime's, by name; a name in {@link IsomerToolsRuntimeFormat} throws `DUPLICATE_FORMAT`. */
  formats?: Readonly<Record<string, IsomerToolsFormat>> | undefined;
  /** Whether `isomer_render` draws the title and subtitle in the runtime's formats. Defaults to `true`. */
  heading?: boolean | undefined;
  /**
   * Answers `isomer_request_view` as an MCP App, when the runtime has an `html` surface: the tool
   * links to the shell at `uri` (defaults to `ISOMER_APP_URI`), and each result carries the view's
   * HTML, or a short error, in `_meta`. The result's `content` stays the JSON composition result,
   * and the description tells the model the user already sees the view, so a client without
   * MCP Apps shows the user nothing unless the model renders anyway. Set it only for a client that
   * draws MCP Apps: one that declared `io.modelcontextprotocol/ui`, or, on a stateless server that
   * never sees that declaration, one the host knows by `User-Agent` or configuration. A stateless
   * server that cannot tell links its own tools with `isomerAppToolMeta()` and answers with
   * `renderAppResult()`, whose Markdown any client reads. Defaults to `false`.
   *
   * @see https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx#resource-discovery
   */
  app?: boolean | { uri?: string | undefined } | undefined;
}

type HostContextOption<THostContext> = undefined extends THostContext
  ? { hostContext?: THostContext }
  : { hostContext: THostContext };

/** Options for {@link createIsomerTools}. `hostContext` reaches `viewRegistry.request`, and is required when the runtime's host context excludes `undefined`. */
export type IsomerToolsOptions<THostContext = unknown> =
  IsomerToolsBaseOptions<THostContext> & HostContextOption<THostContext>;

/** Options for `createIsomerViewTools`: the render options of {@link IsomerToolsOptions}, and `hostContext` on the same terms. */
export type IsomerViewToolsOptions<THostContext = unknown> = Pick<
  IsomerToolsBaseOptions<THostContext>,
  'runtime' | 'frame' | 'formats' | 'heading'
> &
  HostContextOption<THostContext>;

/** Options for the guide, the resources, and the prompts. */
export type IsomerGuideOptions = Pick<
  IsomerToolsBaseOptions,
  'runtime' | 'guide' | 'rules' | 'examples' | 'profile'
>;
