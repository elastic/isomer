/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import {
  type AnyPrimitiveDefinition,
  definePrimitive,
  type PrimitiveNode,
} from '../define/primitive_module';

import type { EnhancementDefinition } from './enhancements';
import {
  definePrimitivePack,
  type PrimitivePack,
  UNCATEGORIZED_GROUP_TITLE,
} from './primitive_pack';

const renderers = {
  react: () => null,
  text: () => '',
  markdown: () => [],
};

const leaf = (type: string, group?: string) =>
  definePrimitive<PrimitiveNode>({
    type,
    catalog: {
      type,
      ...(group === undefined ? {} : { group }),
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: {},
    },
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

  it('collects the types whose definitions are Slack assets', () => {
    const pack = definePrimitivePack({
      id: 'charts',
      primitives: [
        { ...leaf('chart'), slackAsset: true },
        leaf('note'),
        { ...leaf('gauge'), slackAsset: true },
      ],
    });
    expect([...pack.slackAssetTypes]).toEqual(['chart', 'gauge']);
  });

  it('copies describe for a shared def onto the pack, and adds no authoring for a pack with neither', () => {
    const describe = { tone: 'How strongly to read the value.' };
    expect(
      definePrimitivePack({
        id: 'documented',
        primitives: [leaf('note')],
        authoring: { describe },
      }).authoring
    ).toEqual({ describe });
    expect(
      definePrimitivePack({ id: 'plain', primitives: [leaf('note')] }).authoring
    ).toBeUndefined();
  });

  it('rejects describe naming one of its primitives', () => {
    const define = () =>
      definePrimitivePack({
        id: 'documented',
        primitives: [leaf('note')],
        authoring: { describe: { note: 'A note.' } },
      });
    expect(define).toThrow(
      'primitive pack "documented": authoring.describe names primitive type "note"; set its catalog.description instead'
    );
    expect(caught(define)).toMatchObject({ code: 'INVALID_PACK_AUTHORING' });
  });

  it('groups each primitive under its catalog.group, titles in order of first appearance', () => {
    const pack = definePrimitivePack({
      id: 'grouped',
      primitives: [
        leaf('quote', 'Text'),
        leaf('stack', 'Layout'),
        leaf('loose'),
        leaf('note', 'Text'),
      ],
      authoring: { describe: { tone: 'A tone.' } },
    });
    expect(pack.authoring).toEqual({
      describe: { tone: 'A tone.' },
      groups: [
        { title: 'Text', types: ['quote', 'note'] },
        { title: 'Layout', types: ['stack'] },
      ],
    });
  });

  it('orders all titles by authoring.groups', () => {
    const pack = definePrimitivePack({
      id: 'grouped',
      primitives: [
        leaf('quote', 'Text'),
        leaf('stack', 'Layout'),
        leaf('chart', 'Data'),
      ],
      authoring: { groups: ['Data', 'Layout', 'Text'] },
    });
    expect(pack.authoring?.groups).toEqual([
      { title: 'Data', types: ['chart'] },
      { title: 'Layout', types: ['stack'] },
      { title: 'Text', types: ['quote'] },
    ]);
  });

  it('rejects a primitive group missing from the explicit order', () => {
    for (const groups of [['Charts'], []]) {
      const define = () =>
        definePrimitivePack({
          id: 'grouped',
          primitives: [
            ...(groups.length ? [leaf('other', 'Charts')] : []),
            leaf('chart', 'Charst'),
          ],
          authoring: { groups },
        });
      expect(define).toThrow(
        'primitive pack "grouped": primitive "chart" has catalog.group "Charst", which authoring.groups does not list'
      );
      expect(caught(define)).toMatchObject({ code: 'INVALID_PACK_GROUPS' });
    }
  });

  it.each([
    [
      'a catalog.group with the reserved title',
      [leaf('note', UNCATEGORIZED_GROUP_TITLE)],
      [],
      `group title "${UNCATEGORIZED_GROUP_TITLE}" is reserved for primitives in no group`,
    ],
    [
      'the reserved title in authoring.groups',
      [leaf('note', 'Text')],
      [UNCATEGORIZED_GROUP_TITLE],
      `group title "${UNCATEGORIZED_GROUP_TITLE}" is reserved for primitives in no group`,
    ],
    [
      'a title twice in authoring.groups',
      [leaf('note', 'Text')],
      ['Text', 'Text'],
      'authoring.groups lists "Text" twice',
    ],
    [
      'a title in authoring.groups no primitive names',
      [leaf('note', 'Text')],
      ['Text', 'Txet'],
      `authoring.groups lists "Txet", which no primitive's catalog.group names`,
    ],
  ])('rejects %s', (_, primitives, groups, message) => {
    const define = () =>
      definePrimitivePack({
        id: 'grouped',
        primitives,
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
