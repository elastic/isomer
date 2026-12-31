/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { z, type ZodType } from 'zod';

import {
  SURFACE_NAME_PATTERN,
  SURFACE_NAMES,
} from '../composition/body_node_base';
import type { Composition } from '../composition/composition';
import { STRUCTURED_VALUE_FORMATS } from '../composition/structured_value';
import type {
  AnyPrimitiveDefinition,
  PrimitiveNode,
} from '../define/primitive_module';
import {
  bodyNodeSurfacesSchema,
  definePrimitive,
  unresolvedBodyNodeSchema,
} from '../define/primitive_module';
import { structuredValueSchema as rootStructuredValueSchema } from '../entries';
import { buildCompositionJsonSchema as assemblyBuildCompositionJsonSchema } from '../entries/assembly';

import {
  authoringSchemaSubset,
  buildAuthoringJsonSchema,
} from './authoring_schema';
import { resolveVocabulary } from './composition_schema';
import { buildCompositionJsonSchema } from './json_schema';
import {
  createCompositionParser,
  createCompositionValidator,
} from './validation';
import { namedColorSchema } from './value_schemas';

const renderers = {
  react: () => null,
  text: () => '',
  markdown: () => [],
};

const define = definePrimitive<PrimitiveNode>;

const leaf = (type: string): AnyPrimitiveDefinition =>
  define({
    type,
    catalog: { type, purpose: '', useWhen: [], avoidWhen: [], example: {} },
    examples: [],
    schema: z.object({ type: z.literal(type) }),
    renderers,
  });

const container: AnyPrimitiveDefinition = define({
  type: 'holder',
  catalog: {
    type: 'holder',
    purpose: '',
    useWhen: [],
    avoidWhen: [],
    example: {},
  },
  examples: [],
  schema: z.object({
    type: z.literal('holder'),
    child: unresolvedBodyNodeSchema,
  }),
  schemaFor: (bodyNodeSchema: ZodType<unknown>) =>
    z.object({ type: z.literal('holder'), child: bodyNodeSchema }),
  renderers,
});

const defsOf = (
  schema: Record<string, unknown>
): Record<string, { properties?: { child?: { $ref?: string } } }> =>
  (schema.$defs ?? {}) as Record<
    string,
    { properties?: { child?: { $ref?: string } } }
  >;

describe('buildCompositionJsonSchema', () => {
  it('restores the registry when two schemas claim one `$defs` name', () => {
    const alpha = leaf('alpha');
    const member = resolveVocabulary([alpha]).members.get('alpha')!;
    const metadata = { description: 'Kept' };
    z.globalRegistry.add(member, metadata);
    try {
      const before = buildCompositionJsonSchema([alpha]);
      expect(() =>
        buildCompositionJsonSchema([alpha, leaf('bodyNode')])
      ).toThrow();
      expect(z.globalRegistry.get(member)).toEqual(metadata);
      expect(buildCompositionJsonSchema([alpha])).toEqual(before);
    } finally {
      z.globalRegistry.remove(member);
    }
  });

  it('leaves a loose primitive open', () => {
    const loose = define({
      type: 'loose',
      catalog: {
        type: 'loose',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.looseObject({ type: z.literal('loose') }),
      renderers,
    });
    const projected = defsOf(buildCompositionJsonSchema([loose])).loose as {
      additionalProperties?: unknown;
    };
    expect(projected.additionalProperties).toEqual({});
  });

  it('leaves open an object the validator keeps unknown keys on', () => {
    const projected = buildCompositionJsonSchema([leaf('alpha')]) as {
      properties: { meta: { additionalProperties?: boolean } };
    };
    // `meta.extra` is a key `Composition` does not declare.
    const composition = {
      type: 'view',
      meta: { extra: true },
      body: [{ type: 'alpha' }],
    } as Composition;
    expect(projected.properties.meta).not.toHaveProperty(
      'additionalProperties'
    );
    const checked = createCompositionValidator([leaf('alpha')])(composition);
    expect(checked.errors).toEqual([]);
    expect(checked.composition?.meta).toEqual({ extra: true });
  });

  it('keeps a primitive closed', () => {
    expect(
      defsOf(buildCompositionJsonSchema([leaf('alpha')])).alpha
    ).toMatchObject({ additionalProperties: false });
  });

  it('is exported from the assembly entry', () => {
    expect(assemblyBuildCompositionJsonSchema).toBe(buildCompositionJsonSchema);
  });

  it('names a schemaFor container and its recursive body-node reference', () => {
    const projected = buildCompositionJsonSchema([container, leaf('alpha')]);
    const defs = defsOf(projected);

    expect(defs.holder).toBeTypeOf('object');
    expect(defs.alpha).toBeTypeOf('object');
    expect(defs.bodyNode).toBeTypeOf('object');
    expect(defs.holder?.properties?.child).toEqual({
      $ref: '#/$defs/bodyNode',
    });
  });

  it('keeps a property description on a schema also registered for its id', () => {
    const describedContainer: AnyPrimitiveDefinition = define({
      type: 'labeledHolder',
      catalog: {
        type: 'labeledHolder',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({
        type: z.literal('labeledHolder'),
        children: z.array(unresolvedBodyNodeSchema).min(1),
      }),
      schemaFor: (bodyNodeSchema: ZodType<unknown>) =>
        z.object({
          type: z.literal('labeledHolder'),
          children: z.array(bodyNodeSchema).min(1).describe('The held nodes.'),
        }),
      renderers,
    });
    const projected = buildCompositionJsonSchema([
      describedContainer,
      leaf('alpha'),
    ]) as {
      $defs: Record<
        string,
        { properties: Record<string, unknown> } | undefined
      >;
    };
    const children = projected.$defs.labeledHolder?.properties.children as {
      description?: string;
    };

    expect(children.description).toBe('The held nodes.');
  });

  it('restores the global registry after naming a schema twice', () => {
    const alpha = leaf('alpha');
    const { members } = resolveVocabulary([alpha]);
    const member = members.get('alpha') as ZodType;

    buildCompositionJsonSchema([alpha], {
      extraDefs: [{ schema: member, id: 'alphaAlias' }],
    });

    expect(z.globalRegistry.get(member)).toBeUndefined();
  });

  it('emits an optional version const and a view title by default', () => {
    const projected = buildCompositionJsonSchema([leaf('note')]);
    const properties = projected.properties as
      Record<string, { const?: unknown }> | undefined;
    const required = projected.required as string[] | undefined;

    expect(projected.title).toBe('View');
    expect(properties?.version?.const).toBe(1);
    expect(required ?? []).not.toContain('version');
  });
});

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const collectDefs = (
  schema: Record<string, unknown>
): Record<string, unknown> => (schema.$defs ?? {}) as Record<string, unknown>;

const metricPrimitive = define({
  type: 'metric',
  catalog: {
    type: 'metric',
    purpose: '',
    useWhen: [],
    avoidWhen: [],
    example: { type: 'metric', value: 1 },
  },
  examples: [],
  schema: z.object({
    type: z.literal('metric'),
    value: z.number().int(),
    count: z.number().int(),
    tone: namedColorSchema,
    accent: namedColorSchema,
    stacked: z.boolean().optional(),
  }),
  renderers,
});

describe('buildAuthoringJsonSchema', () => {
  it('names shared SDK value schemas and keeps bodyNode', () => {
    const projected = buildAuthoringJsonSchema([metricPrimitive]);
    const defs = collectDefs(projected);

    expect(defs.tone).toMatchObject({ type: 'string' });
    expect(Array.isArray((defs.tone as { enum?: unknown }).enum)).toBe(true);
    expect(defs.bodyNode).toBeTypeOf('object');
    expect(defs.metric).toBeTypeOf('object');
  });

  it('closes an object a parse strips unknown keys from', () => {
    const projected = buildAuthoringJsonSchema([leaf('alpha')]) as {
      properties: { meta: { additionalProperties?: boolean } };
    };
    const parsed = createCompositionParser([leaf('alpha')])({
      type: 'view',
      meta: { extra: true },
      body: [{ type: 'alpha' }],
    });
    expect(projected.properties.meta.additionalProperties).toBe(false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.composition?.meta).toEqual({});
  });

  it("names a pack's own union with the root entry's structuredValueSchema as structuredValue", () => {
    const field = define({
      type: 'field',
      catalog: {
        type: 'field',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({
        type: z.literal('field'),
        value: z.union([z.string().max(1000), rootStructuredValueSchema]),
      }),
      renderers,
    });
    const defs = collectDefs(buildAuthoringJsonSchema([field]));

    expect(JSON.stringify(defs.field)).toContain('"#/$defs/structuredValue"');
    expect(defs.structuredValue).toMatchObject({
      properties: { format: { enum: [...STRUCTURED_VALUE_FORMATS] } },
    });
  });

  it('inlines bare scalar defs and flattens ref-only hops', () => {
    const projected = buildAuthoringJsonSchema([metricPrimitive]);
    const defs = collectDefs(projected);

    for (const [id, def] of Object.entries(defs)) {
      if (id === 'bodyNode') {
        continue;
      }
      expect(
        isJsonObject(def) && Object.keys(def).length === 1 && '$ref' in def
      ).toBe(false);
      if (!isJsonObject(def)) {
        continue;
      }
      const hasStructure =
        'properties' in def ||
        'enum' in def ||
        'const' in def ||
        'oneOf' in def ||
        'anyOf' in def;
      if (typeof def.type === 'string' && !hasStructure) {
        expect(['string', 'number', 'integer', 'boolean']).not.toContain(
          def.type
        );
      }
    }
  });

  it('drops MAX_SAFE_INTEGER maxima and node id/surfaces', () => {
    const projected = buildAuthoringJsonSchema([metricPrimitive]);
    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain(String(Number.MAX_SAFE_INTEGER));

    const metric = collectDefs(projected).metric as {
      properties?: Record<string, unknown>;
    };
    expect(metric.properties?.id).toBeUndefined();
    expect(metric.properties?.surfaces).toBeUndefined();
    expect(metric.properties?.value).toBeDefined();
  });

  it('lists the surface names a nested allowlist may use, which validation leaves open', () => {
    const filter = define({
      type: 'filter',
      catalog: {
        type: 'filter',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({
        type: z.literal('filter'),
        shown: bodyNodeSurfacesSchema,
        key: z.string().regex(SURFACE_NAME_PATTERN),
      }),
      renderers,
    });
    const itemsOf = (schema: Record<string, unknown>) => {
      const defs = collectDefs(schema);
      const deref = (value: unknown): Record<string, unknown> => {
        const { $ref } = value as { $ref?: string };
        return (
          $ref === undefined ? value : defs[$ref.replace('#/$defs/', '')]
        ) as Record<string, unknown>;
      };
      const filterDef = defs.filter as {
        properties: Record<string, unknown>;
      };
      return {
        shown: JSON.stringify(deref(deref(filterDef.properties.shown).items)),
        key: JSON.stringify(deref(filterDef.properties.key)),
      };
    };
    const authoring = itemsOf(buildAuthoringJsonSchema([filter]));
    const composition = itemsOf(buildCompositionJsonSchema([filter]));

    expect(authoring.shown).toBe(
      JSON.stringify({ type: 'string', enum: SURFACE_NAMES })
    );
    // A field that only shares the pattern is not an allowlist.
    expect(authoring.key).toBe(composition.key);
    expect(authoring.key).toContain('"pattern"');
    expect(
      JSON.stringify(
        buildAuthoringJsonSchema([filter], {
          surfaceNames: [...SURFACE_NAMES, 'terminal'],
        })
      )
    ).toContain(`"enum":${JSON.stringify([...SURFACE_NAMES, 'terminal'])}`);
    expect(composition.shown).toContain('"pattern"');
    expect(composition.shown).not.toContain('x-isomer');
  });

  it('keeps a field named like the surface-name mark in both projections', () => {
    const marked = define({
      type: 'marked',
      catalog: {
        type: 'marked',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({
        type: z.literal('marked'),
        'x-isomer-surface-name': z.boolean(),
      }),
      renderers,
    });
    for (const schema of [
      buildCompositionJsonSchema([marked]),
      buildAuthoringJsonSchema([marked]),
    ]) {
      const def = collectDefs(schema).marked as {
        properties: Record<string, unknown>;
        required: string[];
      };
      expect(def.properties['x-isomer-surface-name']).toEqual({
        type: 'boolean',
      });
      expect(def.required).toContain('x-isomer-surface-name');
    }
  });

  it('copies a primitive description onto its def, including a schemaFor clone', () => {
    const note = define({
      type: 'note',
      catalog: {
        type: 'note',
        description: 'A single measured value.',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({ type: z.literal('note') }),
      renderers,
    });
    const holder = define({
      type: 'holder',
      catalog: {
        type: 'holder',
        description: 'Holds one child.',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({
        type: z.literal('holder'),
        child: unresolvedBodyNodeSchema,
      }),
      schemaFor: (bodyNodeSchema: ZodType<unknown>) =>
        z.object({ type: z.literal('holder'), child: bodyNodeSchema }),
      renderers,
    });
    const projected = buildAuthoringJsonSchema([note, holder, leaf('alpha')]);
    const defs = collectDefs(projected);

    expect((defs.note as { description?: string }).description).toBe(
      'A single measured value.'
    );
    expect((defs.holder as { description?: string }).description).toBe(
      'Holds one child.'
    );
  });

  it('lets describe override a primitive description', () => {
    const note = define({
      type: 'note',
      catalog: {
        type: 'note',
        description: 'From the catalog.',
        purpose: '',
        useWhen: [],
        avoidWhen: [],
        example: {},
      },
      examples: [],
      schema: z.object({ type: z.literal('note') }),
      renderers,
    });
    const projected = buildAuthoringJsonSchema([note], {
      describe: { note: 'From the options.' },
    });

    expect(
      (collectDefs(projected).note as { description?: string }).description
    ).toBe('From the options.');
  });

  it('describes named defs', () => {
    const projected = buildAuthoringJsonSchema([metricPrimitive], {
      describe: { tone: 'must be one of the named tones' },
    });
    const tone = collectDefs(projected).tone as { description?: string };

    expect(tone.description).toBe('must be one of the named tones');
  });

  it('serializes smaller than the validator projection', () => {
    const authoring = buildAuthoringJsonSchema([metricPrimitive, leaf('note')]);
    const validator = buildCompositionJsonSchema([
      metricPrimitive,
      leaf('note'),
    ]);

    expect(JSON.stringify(authoring).length).toBeLessThan(
      JSON.stringify(validator).length
    );
  });

  it('leaves id and surfaces on the validator projection', () => {
    const validator = buildCompositionJsonSchema([metricPrimitive]);
    const metric = collectDefs(validator).metric as {
      properties?: Record<string, unknown>;
    };
    expect(metric.properties?.id).toBeDefined();
    expect(metric.properties?.surfaces).toBeDefined();
  });
});

describe('buildAuthoringJsonSchema own keys', () => {
  const primitiveOf = (
    type: string,
    shape: Record<string, ZodType>
  ): AnyPrimitiveDefinition =>
    define({
      type,
      catalog: { type, purpose: '', useWhen: [], avoidWhen: [], example: {} },
      examples: [],
      schema: z.object({ type: z.literal(type), ...shape }),
      renderers,
    });

  const withInherited = (key: string, value: unknown, run: () => void) => {
    Object.defineProperty(Object.prototype, key, {
      configurable: true,
      value,
      writable: true,
    });
    try {
      run();
    } finally {
      delete (Object.prototype as Record<string, unknown>)[key];
    }
  };

  const scalar = z.string().min(1);

  afterEach(() => {
    delete (Object.prototype as { description?: unknown }).description;
  });

  it('describes only a def the schema holds, never Object.prototype', () => {
    buildAuthoringJsonSchema([leaf('alpha')], {
      describe: JSON.parse('{"__proto__": "x"}') as Record<string, string>,
    });

    expect(({} as { description?: unknown }).description).toBeUndefined();
  });

  it('keeps an own __proto__ property through the rewrite passes', () => {
    const shape: Record<string, ZodType> = { a: scalar, b: scalar };
    Object.defineProperty(shape, '__proto__', {
      configurable: true,
      enumerable: true,
      value: z.string(),
      writable: true,
    });
    const { odd } = collectDefs(
      buildAuthoringJsonSchema([primitiveOf('odd', shape)])
    ) as { odd: { properties: Record<string, unknown>; required: string[] } };

    expect(odd.required).toContain('__proto__');
    expect(Object.hasOwn(odd.properties, '__proto__')).toBe(true);
  });

  it('keeps a def whose id is __proto__', () => {
    const $defs = collectDefs(buildAuthoringJsonSchema([leaf('__proto__')]));

    expect(Object.hasOwn($defs, '__proto__')).toBe(true);
  });

  it('inlines a bare scalar def whatever Object.prototype holds', () => {
    withInherited('const', 'x', () => {
      const { pair } = collectDefs(
        buildAuthoringJsonSchema([
          primitiveOf('pair', { a: scalar, b: scalar }),
        ])
      ) as { pair: { properties: Record<string, unknown> } };

      expect(pair.properties.a).toEqual({ type: 'string', minLength: 1 });
    });
  });
});

describe('authoringSchemaSubset', () => {
  const badge = define({
    type: 'badge',
    catalog: {
      type: 'badge',
      purpose: '',
      useWhen: [],
      avoidWhen: [],
      example: {},
    },
    examples: [],
    schema: z.object({ type: z.literal('badge'), tone: namedColorSchema }),
    renderers,
  });
  const schema = buildAuthoringJsonSchema([container, badge, leaf('alpha')]);

  const refsIn = (value: unknown): string[] =>
    [...JSON.stringify(value).matchAll(/"#\/\$defs\/([^"]+)"/g)].map(
      ([, id]) => id ?? ''
    );

  it('keeps the defs a type reaches and nothing else', () => {
    const { $defs } = authoringSchemaSubset(schema, ['badge']);

    expect(Object.keys($defs).sort()).toEqual(['badge', 'tone']);
    expect($defs.badge).toEqual(defsOf(schema).badge);
  });

  it('stubs the body-node union rather than every primitive', () => {
    const { $defs } = authoringSchemaSubset(schema, ['holder']);

    expect(Object.keys($defs).sort()).toEqual(['bodyNode', 'holder']);
    expect(refsIn($defs.bodyNode)).toEqual([]);
    for (const id of refsIn($defs)) {
      expect(Object.hasOwn($defs, id)).toBe(true);
    }
  });

  it('never reads an inherited key as a def', () => {
    expect(authoringSchemaSubset(schema, ['constructor']).$defs).toEqual({});
  });
});
