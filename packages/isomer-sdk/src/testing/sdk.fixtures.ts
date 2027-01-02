/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, type ZodType } from 'zod';

import {
  type DefaultPackTypes,
  definePrimitiveFor,
  type PrimitiveNodeOf,
  unresolvedBodyNodeSchema,
} from '../define/primitive_module';
import { definePrimitivePack } from '../pack/primitive_pack';
import { md } from '../render/markdown/builder';
import { markdownContentToText } from '../render/markdown/text';

const catalog = (type: string) => ({
  purpose: type,
  useWhen: [] as string[],
  avoidWhen: [] as string[],
});

const noteSchema = z.object({ body: z.string() });
const chartSchema = z.object({ label: z.string() });
const captionSchema = z.object({ body: z.string() });
const itemsSchema = z.object({ items: z.array(unresolvedBodyNodeSchema) });
const itemsSchemaFor = (bodyNodeSchema: ZodType<unknown>) =>
  z.object({ items: z.array(bodyNodeSchema) });

export type NoteNode = PrimitiveNodeOf<'note', typeof noteSchema>;
export type ChartNode = PrimitiveNodeOf<'chart', typeof chartSchema>;
export type CaptionNode = PrimitiveNodeOf<'caption', typeof captionSchema>;
export type StackNode = PrimitiveNodeOf<'stack', typeof itemsSchema>;
export type GroupNode = PrimitiveNodeOf<'group', typeof itemsSchema>;

export type FixtureNode =
  NoteNode | ChartNode | CaptionNode | StackNode | GroupNode;

/** The fixture pack's types: a one-token palette, everything else the default. */
export interface InkPackTypes extends DefaultPackTypes {
  theme: { ink: string };
}

const definePrimitive = definePrimitiveFor<InkPackTypes>();

const notePrimitive = definePrimitive({
  type: 'note',
  catalog: catalog('note'),
  examples: [{ body: 'Hello' }],
  schema: noteSchema,
  metrics: { snapshotHeight: () => 16 },
  renderers: {
    react: (node) => node.body,
    text: (node) => node.body,
    markdown: (node) => md.paragraph(node.body),
    slack: (node) => ({
      type: 'section',
      text: { type: 'mrkdwn', text: node.body },
    }),
  },
});

const chartPrimitive = definePrimitive({
  type: 'chart',
  catalog: catalog('chart'),
  examples: [{ label: 'Series' }],
  schema: chartSchema,
  metrics: { snapshotHeight: () => 64 },
  renderers: {
    react: (node) => node.label,
    text: (node) => node.label,
    markdown: (node) => md.paragraph(node.label),
  },
});

const captionPrimitive = definePrimitive({
  type: 'caption',
  catalog: catalog('caption'),
  examples: [{ body: 'Aside' }],
  schema: captionSchema,
  renderers: {
    react: (node) => node.body,
    text: (node) => node.body,
    markdown: (node) => md.paragraph(node.body),
  },
});

const stackPrimitive = definePrimitive({
  type: 'stack',
  catalog: catalog('stack'),
  examples: [{ items: [{ type: 'note', body: 'Hello' }] }],
  schema: itemsSchema,
  schemaFor: itemsSchemaFor,
  children: (node) =>
    node.items.map((item, index) => ({
      node: item,
      path: `items[${index}]`,
    })),
  metrics: { snapshotHeight: () => 32 },
  renderers: {
    react: (node, { context, scope }) =>
      node.items.map((item) => scope.renderReact(item, context)),
    text: (node, { scope }) =>
      node.items
        .map((item) => scope.renderText(item))
        .filter((text) => text.length > 0)
        .join('\n'),
    markdown: (node, { scope }) =>
      node.items.map((item) => scope.renderMarkdownContent(item)),
  },
});

const groupPrimitive = definePrimitive({
  type: 'group',
  catalog: catalog('group'),
  examples: [{ items: [{ type: 'note', body: 'Hello' }] }],
  schema: itemsSchema,
  schemaFor: itemsSchemaFor,
  children: (node) =>
    node.items.map((item, index) => ({
      node: item,
      path: `items[${index}]`,
    })),
  metrics: { snapshotHeight: () => 32 },
  renderers: {
    react: (node, { context, scope }) =>
      node.items.map((item) => scope.renderReact(item, context)),
    text: (node, { scope }) =>
      node.items
        .map((item) => scope.renderText(item))
        .filter((text) => text.length > 0)
        .join('\n'),
    markdown: (node, { scope }) =>
      node.items.map((item) => scope.renderMarkdownContent(item)),
    // Recurses like a real container, so a child with no `slack` renderer has
    // to degrade inside this call or not at all.
    slack: (node, { collector, scope }) =>
      node.items.flatMap((item) => [...scope.renderSlack(item, collector)]),
  },
});

export const fixturePack = definePrimitivePack({
  id: 'sdk.fixture',
  surfaces: ['slack'],
  slackAssetTypes: ['chart'],
  primitives: [
    notePrimitive,
    chartPrimitive,
    captionPrimitive,
    stackPrimitive,
    groupPrimitive,
  ],
});

export const fixtureDefinitions = fixturePack.primitives;

const markdownSchema = z.object({ text: z.string() });

export type MarkdownNode = PrimitiveNodeOf<'markdown', typeof markdownSchema>;

/** Authored GFM, as a host's `markdown` primitive holds it; no `slack` renderer, so Slack reads its Markdown. */
export const markdownPrimitive = definePrimitive({
  type: 'markdown',
  catalog: catalog('markdown'),
  examples: [{ text: '**Hello**' }],
  schema: markdownSchema,
  renderers: {
    react: () => null,
    text: ({ text }) => markdownContentToText(md.authored(text)),
    markdown: ({ text }) => md.authored(text),
  },
});

// ---------------------------------------------------------------------------
// Conformance subject
// ---------------------------------------------------------------------------

const tileSchema = z.object({ body: z.string() });

export type TileNode = PrimitiveNodeOf<'tile', typeof tileSchema>;
export type TileGroupNode = PrimitiveNodeOf<'tileGroup', typeof itemsSchema>;

const tilePrimitive = definePrimitive({
  type: 'tile',
  catalog: catalog('tile'),
  examples: [{ body: 'Tile' }],
  schema: tileSchema,
  metrics: { snapshotHeight: () => 24 },
  renderers: {
    react: (node) => node.body,
    text: (node) => node.body,
    markdown: (node) => md.paragraph(node.body),
    slack: (node) => ({
      type: 'section',
      text: { type: 'mrkdwn', text: node.body },
    }),
  },
});

const tileGroupPrimitive = definePrimitive({
  type: 'tileGroup',
  catalog: catalog('tileGroup'),
  examples: [{ items: [{ type: 'tile', body: 'Tile' }] }],
  schema: itemsSchema,
  schemaFor: itemsSchemaFor,
  children: (node) =>
    node.items.map((item, index) => ({ node: item, path: `items[${index}]` })),
  metrics: { snapshotHeight: () => 48 },
  renderers: {
    react: (node, { context, scope }) =>
      node.items.map((item) => scope.renderReact(item, context)),
    text: (node, { scope }) =>
      node.items.map((item) => scope.renderText(item)).join('\n'),
    markdown: (node, { scope }) =>
      node.items.map((item) => scope.renderMarkdownContent(item)),
    slack: (node, { collector, scope }) =>
      node.items.flatMap((item) => [...scope.renderSlack(item, collector)]),
  },
});

/**
 * The conformance subject: every primitive declares `metrics.snapshotHeight`, which
 * the height case asserts on when a harness opts in. `fixturePack` cannot
 * serve, since its `caption` is the missing-metric case other tests need.
 */
export const conformancePack = definePrimitivePack({
  id: 'sdk.conformance',
  surfaces: ['slack'],
  primitives: [tilePrimitive, tileGroupPrimitive],
});

export const conformanceDefinitions = conformancePack.primitives;
