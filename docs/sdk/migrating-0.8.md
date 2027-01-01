# Migrating from 0.7 to 0.8

0.8.0 enforces a rule 0.7 only documented: a primitive's schema cannot rewrite the value it parses. A 0.7 `Composition` stays valid, and no surface's output changes.

## `definePrimitive` rejects schema defaults and transforms

A renderer receives the node as written, so a value only `parse` returns never reaches it. In 0.7 a field declared with `.default()` was required in the authoring JSON Schema and declarations, optional to `validate`, and `undefined` in every renderer, which threw on the first omitted value.

`definePrimitive` now throws an `IsomerError` with code `SCHEMA_REWRITES_INPUT` when a primitive's `schema`, or a container's `schemaFor` result when it is called, uses one of the input-rewriting methods in the table below, and names the field:

| 0.7 layer | Replace with |
| --- | --- |
| `.default(value)`, `.prefault(value)` | `.optional()`, a `.describe()` that says what omitting it means, and `node.field ?? value` in each renderer |
| `.catch(value)` | The field's own schema, so an invalid value is a validation error |
| `.transform()`, a `.pipe()` whose input or output schema rewrites, `z.preprocess()`, `z.codec()`, `z.stringbool()`, `z.success()` | The input schema alone, with the conversion in the renderer |
| `z.coerce.*` | The plain schema of the type an author writes |
| `.trim()`, `.toLowerCase()`, `.toUpperCase()`, `.normalize()`, `.slugify()`, `.overwrite()`, `z.url({ normalize: true })` | A refinement that rejects the unnormalized value, or the normalization in the renderer |

```ts
// 0.7
tone: z.enum(['neutral', 'good']).default('neutral'),
// 0.8
tone: z.enum(['neutral', 'good']).optional().describe('Absent means `neutral`.'),
// in each renderer
const tone = node.tone ?? 'neutral';
```

The walk stops at a container's child slots, so a nested node from another pack is checked by its own definition. `runPrimitiveInventoryConformance` asserts the same rule, so a pack still built against 0.7 sees the failure in its tests. See [Defaults](primitives.md#defaults).

## Authoring

`fromChildren` and `fromTextChildren` brands are read through `.optional()`, `.nullable()`, and `.readonly()`. 0.7 also read them through `.default()`, which a primitive schema can no longer declare.
