# Migrating from 0.7 to 0.8

0.8.0 changes how `definePrimitive` is called: `type` is written once, and the node type is derived from the schema. `definePrimitivePack` drops `surfaces`. A 0.7 `Composition` stays valid, and no surface's output changes. A definition that names its node type, `definePrimitive<NoteNode>(…)`, no longer compiles. One that names none still runs, because a matching `type` is still accepted everywhere, and compiles when its renderers fit the node its schema describes.

## The definition

0.7:

```ts
const noteSchema = z.object({ type: z.literal('note'), body: z.string() });

export interface NoteNode extends PrimitiveNode {
  type: 'note';
  body: string;
}

export const note = definePrimitive<NoteNode>({
  type: 'note',
  schema: noteSchema,
  catalog: {
    type: 'note',
    purpose: 'Say one thing.',
    useWhen: ['…'],
    avoidWhen: ['…'],
    example: { type: 'note', body: 'Hi' },
  },
  examples: [{ type: 'note', body: 'Hi' }],
  renderers: { … },
});
```

0.8:

```ts
const noteSchema = z.object({ body: z.string() });

export type NoteNode = PrimitiveNodeOf<'note', typeof noteSchema>;

export const note = definePrimitive({
  type: 'note',
  schema: noteSchema,
  catalog: {
    purpose: 'Say one thing.',
    useWhen: ['…'],
    avoidWhen: ['…'],
  },
  examples: [{ body: 'Hi' }],
  renderers: { … },
});
```

- **`type` leaves the schema.** `definePrimitive` puts `type: z.literal('note')` first, keeping the schema's checks and `.describe()`, then adds `id` and `surfaces` and closes it to unknown keys, as before. A schema may still declare `type`, but only as the same literal.
- **`type` leaves the catalog and examples.** `catalog.type` is derived. An example may leave out `type`, which is filled in on `definition.examples`; one that keeps it must write the primitive's.
- **`catalog.example` is optional.** It defaults to the first entry of `examples`, or that entry's `node` when it is named. Write it only when the prompt should show a different node.

[Primitives](primitives.md#a-complete-primitive) has the full shape.

## Node types come from the schema

Renderers, `sanitize`, `children` and `metrics` receive `PrimitiveNodeOf<'note', typeof noteSchema>`: `PrimitiveNode & { type: 'note' } & z.input<typeof noteSchema>`. It is the schema's input, so a field with a `.default()` is optional in it.

- **Delete hand-written node interfaces.** Export `PrimitiveNodeOf<type, typeof schema>` under the old name instead, so the type cannot drift from the schema.
- **Drop explicit type arguments.** `definePrimitive<NoteNode>(…)` is a compile error: `type` and `schema` are the only inferred inputs, and there is no `TNode` parameter. The same holds for the function `definePrimitiveFor<T>()` returns.
- **Container children are loose nodes.** A container's node type comes from its standalone `schema`, whose child slot is `unresolvedBodyNodeSchema`, so a child is typed as any node with a string `type`, not a union of the pack's own nodes. `schemaFor` returns the bound schema, also without `type`. Narrow a child with a type guard where a renderer needs one; `scope` already takes any node.

A pack wrapping `definePrimitive` types its wrapper with `PrimitiveInput<TType, TSchema, T>` and `DefinedPrimitive<TType, TSchema, T>` ([Pack contract](../primitives/slides/contract.md)). A catalog or example list kept in its own module is typed `PrimitiveCatalogInput<NoteNode>` or `readonly PrimitiveExampleInput<NoteNode>[]`.

## The pack

- **Delete `surfaces` from `definePrimitivePack`.** Nothing read it: dispatch and capability reports already followed each primitive's own `renderers`, so a pack could not promise a surface for all its primitives and did not need to. Passing it is a compile error, and `PrimitivePack.surfaces` is gone. Which primitives draw `slack` or a registered surface natively is in `getCapabilities().support`, by primitive.

## New errors

`definePrimitive` throws an `IsomerError` at definition time with code:

- `PRIMITIVE_TYPE_MISMATCH` when the schema, an example, `catalog.type` or `catalog.example` states a `type` other than the primitive's.
- `MISSING_PRIMITIVE_EXAMPLE` when there is no `catalog.example` and no example to take one from.

## Contracts without renderers

`primitiveNodeSchema(type, schema)`, on the root and `./schema` entries, builds the schema `definePrimitive` would: `type` first, the node's fields, `id` and `surfaces`, closed to unknown keys. A pack that exports its contracts apart from its renderers exports this rather than the bare schema, which no longer carries `type`.

## `@elastic/isomer-primitives-charts`

- **`<type>Schema` is the full node schema.** `metricSchema`, `gridSchema`, `gridSchemaFor` and the rest are built with `primitiveNodeSchema`. A stand-alone `metricSchema.parse(node)` now keeps `id` and `surfaces` and rejects an unknown key, where 0.7 stripped all three.
- **Node types are derived.** `MetricNode`, `GridNode` and the rest are `PrimitiveNodeOf` types. `GridNode`, `GridPanel`, `GridSection` and `GridReadingEntry` lose their `TNode` parameter, and a panel's `node` is a loose node.
