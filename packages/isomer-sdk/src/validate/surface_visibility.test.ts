/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, it } from 'vitest';

import { createPrimitiveDispatcher } from '../render/primitive_dispatch';
import type { CaptionNode, NoteNode, StackNode } from '../testing/sdk.fixtures';
import { fixtureDefinitions } from '../testing/sdk.fixtures';

import {
  createCompositionParser,
  createCompositionValidator,
  warningsForSurface,
} from './validation';

const validate = createCompositionValidator(fixtureDefinitions);
const parse = createCompositionParser(fixtureDefinitions);
const dispatcher = createPrimitiveDispatcher(fixtureDefinitions);

const view = (body: Array<NoteNode | CaptionNode | StackNode>) => ({
  type: 'composition' as const,
  body,
});

describe('validate vs parse on duplicate ids', () => {
  const spec = view([
    { type: 'note', body: 'A', id: 'dup' },
    { type: 'note', body: 'B', id: 'dup' },
  ]);

  it('parses a duplicate-id spec as valid', () => {
    const result = parse(spec);
    expect(result.valid).toBe(true);
    expect(result.composition).toEqual(spec);
  });

  it('rejects the same spec at validate', () => {
    const result = validate(spec);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      {
        path: 'body[1].id',
        message: 'duplicates id "dup" first used at body[0]',
        nodeType: 'note',
      },
    ]);
  });
});

describe('per-surface visibility hints', () => {
  it('skips a node on surfaces it opts out of and keeps it elsewhere', () => {
    const node: NoteNode = {
      type: 'note',
      body: 'Dense table context',
      surfaces: ['react', 'markdown'],
    };

    expect(dispatcher.renderMarkdown(node)).toContain('Dense table context');
    expect(dispatcher.renderText(node)).toBe('');
    expect(dispatcher.renderSlack(node)).toEqual([]);
    expect(dispatcher.renderReact(node)).toBe('Dense table context');
  });

  it('filters container children through the shared dispatch', () => {
    const node: StackNode = {
      type: 'stack',
      items: [
        { type: 'note', body: 'Everywhere' },
        { type: 'note', body: 'HTML only', surfaces: ['react'] },
      ],
    };

    expect(dispatcher.renderText(node)).toContain('Everywhere');
    expect(dispatcher.renderText(node)).not.toContain('HTML only');
    expect(dispatcher.renderReact(node)).toEqual(['Everywhere', 'HTML only']);
  });

  it('warns when every node opts out of a surface', () => {
    const result = validate(
      view([
        { type: 'note', body: 'A', surfaces: ['react', 'snapshot'] },
        { type: 'note', body: 'B', surfaces: ['react'] },
      ])
    );
    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual([
      {
        surface: 'text',
        message: 'composition renders no nodes on surface "text"',
      },
      {
        surface: 'markdown',
        message: 'composition renders no nodes on surface "markdown"',
      },
      {
        surface: 'slack',
        message: 'composition renders no nodes on surface "slack"',
      },
    ]);
  });

  it('narrows warnings to the surface a caller is about to render', () => {
    const result = validate(
      view([
        { type: 'note', body: 'A', surfaces: ['react', 'snapshot'] },
        { type: 'note', body: 'B', surfaces: ['react'] },
      ])
    );

    expect(warningsForSurface(result, 'text')).toEqual([
      {
        surface: 'text',
        message: 'composition renders no nodes on surface "text"',
      },
    ]);
    expect(warningsForSurface(result, 'react')).toEqual([]);
  });

  it('emits no empty-surface warnings when at least one node covers each surface', () => {
    const result = validate(
      view([
        { type: 'note', body: 'A', surfaces: ['react'] },
        { type: 'note', body: 'B' },
      ])
    );
    expect(
      (result.warnings ?? []).filter((warning) =>
        warning.message.startsWith('composition renders no nodes')
      )
    ).toEqual([]);
  });

  it('rejects empty arrays and names that are not surface names', () => {
    expect(
      validate(view([{ type: 'note', body: 'A', surfaces: [] }])).valid
    ).toBe(false);
    const result = validate(
      view([{ type: 'note', body: 'A', surfaces: ['1 react'] }])
    );
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.path).toBe('body[0].surfaces[0]');
    expect(result.errors[0]?.message).toMatch(/^must be a surface name/);
  });
});

describe('surface names a runtime does not know', () => {
  const typo = view([
    { type: 'note', body: 'A' },
    {
      type: 'stack',
      items: [{ type: 'note', body: 'B', surfaces: ['react', 'slak'] }],
    },
  ]);

  it('validates, warning once per known surface where the name appears', () => {
    const result = validate(typo);
    expect(result.valid).toBe(true);
    const unknown = result.warnings.filter(({ message }) =>
      message.startsWith('unknown surface')
    );
    expect(unknown.map(({ surface }) => surface)).toEqual([
      'react',
      'snapshot',
      'text',
      'markdown',
      'slack',
    ]);
    expect(unknown[0]).toEqual({
      surface: 'react',
      path: 'body[1].items[0].surfaces',
      message:
        'unknown surface "slak" on body[1].items[0]; this runtime renders: react, snapshot, text, markdown, slack',
    });
    expect(warningsForSurface(result, 'text')).toContainEqual(unknown[2]);
  });

  it('warns once per node and known surface, naming each unknown name once', () => {
    const result = validate(
      view([
        {
          type: 'note',
          body: 'A',
          surfaces: ['slak', 'react', 'slak', 'tv', 'slak'],
        },
      ])
    );
    const unknown = result.warnings.filter(({ message }) =>
      message.startsWith('unknown')
    );
    expect(unknown.filter(({ surface }) => surface === 'text')).toEqual([
      {
        surface: 'text',
        path: 'body[0].surfaces',
        message:
          'unknown surfaces "slak", "tv" on body[0]; this runtime renders: react, snapshot, text, markdown, slack',
      },
    ]);
    expect(unknown).toHaveLength(5);
  });

  it('knows a registered surface, and warns about one the body draws nothing on', () => {
    const withTerminal = createCompositionValidator(fixtureDefinitions, {
      surfaces: [
        { name: 'terminal' },
        { name: 'watch', visibleAs: 'react', fallback: () => '' },
      ],
    });
    const result = withTerminal(
      view([{ type: 'note', body: 'A', surfaces: ['react', 'slak'] }])
    );
    expect(result.warnings.find(({ surface }) => surface === 'watch')).toEqual(
      expect.objectContaining({ path: 'body[0].surfaces' })
    );
    expect(warningsForSurface(result, 'terminal')).toEqual([
      {
        surface: 'terminal',
        message: 'composition renders no nodes on surface "terminal"',
      },
      expect.objectContaining({
        message:
          'unknown surface "slak" on body[0]; this runtime renders: react, snapshot, text, markdown, slack, terminal, watch',
      }),
    ]);
    expect(
      withTerminal(
        view([{ type: 'note', body: 'A', surfaces: ['terminal'] }])
      ).warnings.filter(({ message }) => message.startsWith('unknown'))
    ).toEqual([]);
  });

  it('counts only the nodes a registered surface draws', () => {
    const withTerminal = createCompositionValidator(fixtureDefinitions, {
      surfaces: [{ name: 'terminal', renderers: { note: () => '' } }],
    });
    const emptyOnTerminal = (body: Array<NoteNode | CaptionNode | StackNode>) =>
      warningsForSurface(withTerminal(view(body)), 'terminal').map(
        ({ message }) => message
      );
    const empty = 'composition renders no nodes on surface "terminal"';

    expect(emptyOnTerminal([{ type: 'caption', body: 'Aside' }])).toEqual([
      empty,
    ]);
    expect(emptyOnTerminal([{ type: 'note', body: 'A' }])).toEqual([]);
    // Nothing draws the stack, so nothing reaches its child.
    expect(
      emptyOnTerminal([{ type: 'stack', items: [{ type: 'note', body: 'A' }] }])
    ).toEqual([empty]);

    // A container the surface draws may draw its children through another
    // surface, so a visible child counts though nothing draws its type here.
    const delegating = createCompositionValidator(fixtureDefinitions, {
      surfaces: [{ name: 'terminal', renderers: { stack: () => '' } }],
    });
    const stackOf = (surfaces?: string[]) =>
      view([
        {
          type: 'stack',
          items: [
            { type: 'caption', body: 'A', ...(surfaces && { surfaces }) },
          ],
        },
      ]);
    expect(warningsForSurface(delegating(stackOf()), 'terminal')).toEqual([]);
    expect(
      warningsForSurface(delegating(stackOf(['text'])), 'terminal').map(
        ({ message }) => message
      )
    ).toEqual([empty]);
  });
});
