/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import type { Composition } from '../composition/composition';
import {
  type AnyPrimitiveDefinition,
  definePrimitive,
  type PrimitiveNode,
} from '../define/primitive_module';

import type { EnhancementDefinition } from './enhancements';
import {
  type AnyPrimitivePack,
  definePrimitivePack,
  type PackNode,
  type PrimitivePack,
  UNCATEGORIZED_GROUP_TITLE,
} from './primitive_pack';

const renderers = {
  react: () => null,
  text: () => '',
  markdown: () => [],
};

const leaf = (type: string) =>
  definePrimitive<PrimitiveNode>({
    type,
    catalog: { type, purpose: '', useWhen: [], avoidWhen: [], example: {} },
    examples: [],
    schema: z.object({ type: z.literal(type) }),
    renderers,
  });

const caught = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const enhancement = (id: string): EnhancementDefinition => ({
  id,
  appliesTo: () => true,
  script: '',
});

describe('definePrimitivePack', () => {
  it('versions a pack 1 unless it says otherwise', () => {
    expect(
      definePrimitivePack({ id: 'p', primitives: [leaf('a')] }).version
    ).toBe(1);
    expect(
      definePrimitivePack({ id: 'p', version: 3, primitives: [leaf('a')] })
        .version
    ).toBe(3);
  });

  it.each([0, -1, 1.5, Number.NaN, 2 ** 53])(
    'refuses version %s',
    (version) => {
      expect(
        caught(() =>
          definePrimitivePack({ id: 'p', version, primitives: [leaf('a')] })
        )
      ).toMatchObject({ name: 'IsomerError', code: 'INVALID_PACK_VERSION' });
    }
  );

  it('rejects an empty inventory', () => {
    expect(() =>
      definePrimitivePack({ id: 'empty', surfaces: [], primitives: [] })
    ).toThrow('at least one primitive is required');
  });

  it('identifies pack construction failures by name and code', () => {
    try {
      definePrimitivePack({ id: 'empty', surfaces: [], primitives: [] });
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        name: 'IsomerError',
        code: 'EMPTY_PACK',
      });
    }
  });

  it('defaults surfaces to empty when the pack declares none', () => {
    const pack = definePrimitivePack({
      id: 'notes',
      primitives: [leaf('note')],
    });
    expect(pack.surfaces).toEqual([]);
  });

  it('keeps slack and a registered surface', () => {
    expect(
      definePrimitivePack({
        id: 'p',
        surfaces: ['slack', 'terminal'],
        primitives: [leaf('a')],
      }).surfaces
    ).toEqual(['slack', 'terminal']);
  });

  it('ignores a built-in surface every primitive renders', () => {
    expect(
      definePrimitivePack({
        id: 'p',
        surfaces: ['react', 'html', 'text', 'markdown', 'snapshot', 'slack'],
        primitives: [leaf('a')],
      }).surfaces
    ).toEqual(['slack']);
  });

  it.each([
    ['native', 'surface name "native" must be'],
    ['1st', 'surface name "1st" must be'],
  ])('refuses surface %s', (name, message) => {
    const define = () =>
      definePrimitivePack({
        id: 'p',
        surfaces: [name],
        primitives: [leaf('a')],
      });
    expect(define).toThrow(`primitive pack "p": ${message}`);
    expect(caught(define)).toMatchObject({
      name: 'IsomerError',
      code: 'INVALID_SURFACE_NAME',
    });
  });

  it('rejects duplicate enhancement ids', () => {
    expect(() =>
      definePrimitivePack({
        id: 'dup',
        surfaces: [],
        primitives: [leaf('note')],
        enhancements: [enhancement('tableSort'), enhancement('tableSort')],
      })
    ).toThrow('primitive pack "dup": enhancement "tableSort" registered twice');
  });

  it('rejects a node type registered twice', () => {
    expect(() =>
      definePrimitivePack({
        id: 'dup',
        primitives: [leaf('note'), leaf('note')],
      })
    ).toThrow('primitive pack "dup": primitive type "note" registered twice');
    try {
      definePrimitivePack({
        id: 'dup',
        primitives: [leaf('note'), leaf('note')],
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        name: 'IsomerError',
        code: 'DUPLICATE_PRIMITIVE_TYPE',
      });
    }
  });

  it('does not require a slack renderer when the pack declares slack', () => {
    expect(() =>
      definePrimitivePack({
        id: 'chat',
        surfaces: ['slack'],
        primitives: [leaf('note')],
      })
    ).not.toThrow();
  });

  it('copies styleAdapter onto the pack', () => {
    const styleAdapter = {
      createCollector: () => ({}),
      createRenderContext: () => ({}),
      renderStyles: () => '',
    };
    const pack = definePrimitivePack({
      id: 'styled',
      surfaces: [],
      primitives: [leaf('note')],
      styleAdapter,
    });
    expect(pack.styleAdapter).toBe(styleAdapter);
  });

  it('derives styleCollector from the style adapter unless overridden', () => {
    const styleAdapter = {
      styleCollector: 'distillate',
      createCollector: () => ({}),
      createRenderContext: () => ({}),
      renderStyles: () => '',
    };
    const derived = definePrimitivePack({
      id: 'styled',
      primitives: [leaf('note')],
      styleAdapter,
    });
    expect(derived.styleCollector).toBe('distillate');
    const overridden = definePrimitivePack({
      id: 'styled',
      primitives: [leaf('note')],
      styleAdapter,
      styleCollector: 'custom',
    });
    expect(overridden.styleCollector).toBe('custom');
    const bare = definePrimitivePack({
      id: 'plain',
      primitives: [leaf('note')],
    });
    expect(bare.styleCollector).toBeUndefined();
  });

  it('copies authoring onto the pack', () => {
    const authoring = { describe: { note: 'A note.' } };
    const pack = definePrimitivePack({
      id: 'documented',
      surfaces: [],
      primitives: [leaf('note')],
      authoring,
    });
    expect(pack.authoring).toBe(authoring);
  });

  it('rejects a group naming a type the pack does not register', () => {
    const define = () =>
      definePrimitivePack({
        id: 'grouped',
        primitives: [leaf('note')],
        authoring: { groups: [{ title: 'Text', types: ['note', 'quote'] }] },
      });
    expect(define).toThrow(
      'primitive pack "grouped": group "Text" names primitive type "quote", which the pack does not register'
    );
    expect(caught(define)).toMatchObject({ code: 'UNKNOWN_PRIMITIVE_TYPE' });
  });

  it('rejects a type in two groups', () => {
    const define = () =>
      definePrimitivePack({
        id: 'grouped',
        primitives: [leaf('note')],
        authoring: {
          groups: [
            { title: 'Text', types: ['note'] },
            { title: 'Notes', types: ['note'] },
          ],
        },
      });
    expect(define).toThrow(
      'primitive pack "grouped": primitive type "note" is in two groups'
    );
    expect(caught(define)).toMatchObject({ code: 'DUPLICATE_PRIMITIVE_TYPE' });
  });

  it.each([
    [
      'the reserved title',
      [{ title: UNCATEGORIZED_GROUP_TITLE, types: ['note'] }],
      `group title "${UNCATEGORIZED_GROUP_TITLE}" is reserved for primitives in no group`,
    ],
    [
      'a title twice',
      [
        { title: 'Text', types: ['note'] },
        { title: 'Text', types: ['quote'] },
      ],
      'group title "Text" is used twice',
    ],
  ])('rejects a group with %s', (_, groups, message) => {
    const define = () =>
      definePrimitivePack({
        id: 'grouped',
        primitives: [leaf('note'), leaf('quote')],
        authoring: { groups },
      });
    expect(define).toThrow(`primitive pack "grouped": ${message}`);
    expect(caught(define)).toMatchObject({ code: 'INVALID_PACK_GROUPS' });
  });
});

describe('definePrimitivePack theme', () => {
  it('returns PrimitivePack<TTheme> for an explicit palette', () => {
    const pack = definePrimitivePack<{ ink: string }>({
      id: 'charts',
      surfaces: [],
      primitives: [leaf('note')],
    });
    expectTypeOf(pack).toEqualTypeOf<PrimitivePack<{ ink: string }>>();
  });

  it('stays PrimitivePack<unknown> when theme is omitted', () => {
    const pack = definePrimitivePack({
      id: 'notes',
      surfaces: [],
      primitives: [leaf('note')],
    });
    expectTypeOf(pack).toEqualTypeOf<PrimitivePack<unknown>>();
  });
});

describe('definePrimitivePack nodes', () => {
  interface NoteNode extends PrimitiveNode {
    type: 'note';
    text: string;
  }
  interface RuleNode extends PrimitiveNode {
    type: 'rule';
  }
  const notes = definePrimitivePack<unknown, NoteNode>({
    id: 'notes',
    primitives: [leaf('note')],
  });
  const rules = definePrimitivePack<unknown, RuleNode>({
    id: 'rules',
    primitives: [leaf('rule')],
  });
  const undeclared = definePrimitivePack({
    id: 'other',
    primitives: [leaf('other')],
  });

  it('reads the declared union back, across a union of packs', () => {
    expectTypeOf<PackNode<typeof notes>>().toEqualTypeOf<NoteNode>();
    expectTypeOf<PackNode<typeof notes | typeof rules>>().toEqualTypeOf<
      NoteNode | RuleNode
    >();
    expectTypeOf<PackNode<typeof undeclared>>().toEqualTypeOf<PrimitiveNode>();
  });

  it('fits a slot that holds every pack', () => {
    const held: readonly AnyPrimitivePack[] = [notes, rules, undeclared];
    expect(held).toHaveLength(3);
  });

  it('checks a composition written against it', () => {
    const view = (composition: Composition<PackNode<typeof notes>>) =>
      composition;
    expect(view({ type: 'view', body: [{ type: 'note', text: 'a' }] })).toEqual(
      { type: 'view', body: [{ type: 'note', text: 'a' }] }
    );
    // @ts-expect-error a type the pack does not define
    view({ type: 'view', body: [{ type: 'nope' }] });
    // @ts-expect-error a misspelled field
    view({ type: 'view', body: [{ type: 'note', text: 'a', txt: 'a' }] });
    // @ts-expect-error a field of the wrong type
    view({ type: 'view', body: [{ type: 'note', text: 1 }] });
    // @ts-expect-error a missing required field
    view({ type: 'view', body: [{ type: 'note' }] });
  });
});

describe('definePrimitivePack icons', () => {
  const icon = (type: string) => ({
    svg: `<svg viewBox="0 0 16 16" data-type="${type}"></svg>`,
  });
  const withIcon = (type: string) => ({ ...leaf(type), icon: icon(type) });
  const iconsOf = (primitives: AnyPrimitiveDefinition[]) => {
    const { icons } = definePrimitivePack({ id: 'p', primitives });
    if (icons === undefined) {
      throw new Error('definePrimitivePack set no icons');
    }
    return icons;
  };

  it('maps only the primitives that declare an icon', () => {
    const icons = iconsOf([withIcon('note'), leaf('memo')]);
    expect(Object.keys(icons)).toEqual(['note']);
    expect(icons['note']).toEqual(icon('note'));
  });

  it('is an empty frozen null-prototype dictionary when none declares one', () => {
    const icons = iconsOf([leaf('memo')]);
    expect(Object.keys(icons)).toEqual([]);
    expect(Object.isFrozen(icons)).toBe(true);
    expect(Object.getPrototypeOf(icons)).toBeNull();
  });

  it('treats prototype keys as ordinary types', () => {
    const icons = iconsOf([withIcon('__proto__')]);
    expect(Object.keys(icons)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(icons)).toBeNull();
    expect(icons['__proto__']).toEqual(icon('__proto__'));
    const lookup = (type: string) => icons[type];
    expect(lookup('constructor')).toBeUndefined();
    expect(lookup('toString')).toBeUndefined();
  });
});
