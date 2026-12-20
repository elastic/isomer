/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '../../composition/composition';
import type { PrimitiveNode } from '../../define/primitive_module';
import { assertBaseUrl } from '../../validate/url';
import type { TextEnvelopeDispatcher } from '../text/envelope';

import { md, opensIndented, serializeMarkdown } from './builder';

/** Adds GFM to {@link TextEnvelopeDispatcher}. */
export interface MarkdownEnvelopeDispatcher<
  TNode extends PrimitiveNode,
> extends TextEnvelopeDispatcher<TNode> {
  /** Returns the empty string for a node with nothing to show; the envelope drops it rather than emitting a blank block. `options.baseUrl` reaches the renderer's env and every child it renders through `scope`. */
  renderMarkdown(node: TNode, options?: MarkdownNodeOptions): string;
}

/** What a Markdown render carries to each node's renderer. */
export interface MarkdownNodeOptions {
  /** Absolute `http(s)` URL a renderer resolves the links it builds against, such as a route in the host's app. Markdown keeps a relative href as written either way. */
  baseUrl?: string;
}

/** Options for {@link renderMarkdownEnvelope}. */
export interface MarkdownEnvelopeOptions extends MarkdownNodeOptions {
  /** Renders the composition's title and subtitle. Defaults to `true`. Pass `false` when the host already shows the title, or the body opens with its own. */
  heading?: boolean;
}

/** GFM documents joined by blank lines, with `<!---->` before one that opens indented so it cannot continue a list above it. Empty documents are dropped. */
export const joinMarkdownBlocks = (blocks: readonly string[]): string =>
  blocks
    .filter((block) => block.length > 0)
    .map((block, index) =>
      index === 0 || !opensIndented(block) ? block : `<!---->\n\n${block}`
    )
    .join('\n\n');

/**
 * The composition as GFM: title as `h1`, subtitle italicized, then every node
 * that rendered anything. The title and subtitle are text, escaped by
 * {@link serializeMarkdown}.
 */
export const renderMarkdownEnvelope = <TNode extends PrimitiveNode>(
  composition: Composition<TNode>,
  dispatcher: MarkdownEnvelopeDispatcher<TNode>,
  { heading = true, baseUrl }: MarkdownEnvelopeOptions = {}
): string => {
  assertBaseUrl(baseUrl, 'Markdown');
  const options = baseUrl === undefined ? {} : { baseUrl };
  const blocks: string[] = [];
  if (heading && composition.title) {
    blocks.push(serializeMarkdown(md.heading(1, composition.title)));
  }
  if (heading && composition.subtitle) {
    blocks.push(
      serializeMarkdown(md.paragraph(md.emphasis(composition.subtitle)))
    );
  }
  for (const node of composition.body) {
    blocks.push(dispatcher.renderMarkdown(node, options));
  }
  return joinMarkdownBlocks(blocks);
};
