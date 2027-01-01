# Packs

A pack is a vocabulary as a value: an id, a set of primitives, the optional surfaces every one of them implements, the palette its `snapshot` renderers require, and two facts about the vocabulary that only its author can state. `definePrimitivePack` builds one and checks it.

```ts
import { definePrimitivePack } from '@elastic/isomer-sdk';

export const metricsPack = definePrimitivePack({
  id: 'metrics',
  surfaces: ['slack'],
  primitives: [kpi, sparkline],
});
```

This page is the pack **contract**. Composing packs into a runtime is the [runtime's packs page](../runtime/packs.md).

## What you declare

| Field             | Effect                                                                         |
| ----------------- | ------------------------------------------------------------------------------ |
| `id`              | Names the pack in capability reports and errors. Unique across composed packs. |
| `version`         | Optional. The pack's schema version, a positive integer; see below.            |
| `surfaces`        | The optional surfaces (`slack`, or a registered one) the primitives implement. |
| `primitives`      | The definitions. At least one, with unique types, or construction throws.      |
| `enhancements`    | Progressive enhancements this vocabulary supports, by id.                      |
| `slackAssetTypes` | Which of the pack's node types are pictures rather than text.                  |
| `distillery`      | Optional. The Distillate distillery the pack's styles are authored in.         |
| `styleAdapter`    | Optional. The HTML CSS for a pack styled without Distillate.                   |
| `styleCollector`  | Optional. Derived from `styleAdapter.styleCollector` unless overridden.        |
| `authoring`       | Optional. `describe` and index `groups` for agents.                            |
| `inputBudget`     | Optional. The input budget the pack's compositions need; see below.            |

`surfaces` is advisory: dispatch and `describeCapabilities` follow each primitive's own `renderers.slack`, so a primitive without one renders, and reports, Slack as a markdown fallback.

What comes back adds `types`, a set for duplicate detection across packs, and `icons`, each primitive's [icon](primitives.md#names-and-icons) by type for the primitives that declare one, so a host listing them need not walk `primitives`. `composePacks` builds one such map from every pack's definitions, so a pack built by an SDK without `icons` composes too. Both are frozen null-prototype dictionaries, so an absent type, even `constructor`, reads `undefined`. It also normalizes the two optional fields. `styleCollector` is read from `styleAdapter.styleCollector` when the pack does not set it; set it only for a pack whose hooks collect into a shape its adapter does not create.

## `surfaces` reports an intent

Its members are `slack` and the names of [registered surfaces](dispatch.md#registered-surfaces) the pack's primitives carry renderers for. `definePrimitivePack` drops any other built-in name, since every primitive renders it, and throws `INVALID_SURFACE_NAME` on `native` or a name that is not a letter followed by letters, digits, `_`, or `-`. Each stays optional per primitive: the dispatcher converts the mandatory markdown to Block Kit, and a registered surface has its own `fallback`, so declaring one says what the pack aims at rather than imposing a requirement. Omit the field entirely for a pack that renders Slack through that fallback.

There is nothing to declare for `snapshot`. Every pack reaches the `snapshot` surface through its `react` renderers, and whether a runtime _has_ that surface depends on a frame, which is a host input rather than a pack's to promise.

A repeated type in `definePrimitivePack` throws `DUPLICATE_PRIMITIVE_TYPE`; `composePacks` reports the cross-pack case, and a pack `id` two packs share throws `DUPLICATE_PACK_ID`. A `slackAssetTypes` entry the pack does not register throws `UNKNOWN_PRIMITIVE_TYPE`, as an unknown type in `authoring.groups` does.

## `slackAssetTypes`

Which of your node types are self-contained pictures. A channel that cannot draw them inline uploads an image instead: the Slack dispatcher swaps such a node for an `image` block and an upload request, so a chart arrives as a PNG rather than as a markdown approximation of one. A node hidden from `snapshot`, which draws the picture, keeps its Markdown instead.

It is declared here because it is a fact about the vocabulary. A host composing packs it did not write cannot be expected to know which of your types are charts.

## `enhancements`

Progressive enhancements the HTML surface may apply, each an id, a content gate, and usually a script:

```ts
enhancements: [
  {
    id: 'tableSort',
    name: 'Sortable tables',
    description: 'Adds click-to-sort headers on every table in the composition.',
    appliesTo: (body, walk) =>
      someBodyNode(body, 'react', (n) => (n as PrimitiveNode).type === 'table', walk),
    script: `root.querySelectorAll('[data-sortable]').forEach(/* … */);`,
  },
],
```

`name` and `description` are optional host-facing metadata; ids stay the stable keys for `enhancements` render options and `context.enhancements`. A runtime exposes the flattened definitions on `enhancements` so hosts can label controls without maintaining their own id-to-copy maps.

Ids are open strings rather than a closed union, so a second pack can register one without editing a shared type; a runtime rejects duplicate ids across packs. `appliesTo` receives the composition's child walker, so a match nested inside another pack's container is still found, and gating on content is what keeps a view with no matching node from shipping the script at all.

The script is a function body with `root`, the render's `.isomer` section, in scope. Each one runs in its own function, so two enhancements can declare the same `const` and a top-level `return` ends only its own script. It must not look for its root through `document.currentScript`, which is `null` inside a shadow root.

The script must address markup through `data-*` attributes, never class names: class names are minified per render, so a selector written against one is a contract nothing checks. An event meant for the host sets `composed: true` as well as `bubbles: true`; `bubbles` alone stops at a shadow boundary.

An enhancement the host drives, rather than one that runs in the page, omits `script`. One that finds nodes with `findNodeElementPairs` declares `anchors: true`, so a render that resolves it carries [node anchors](rendering.md#node-anchors).

## `authoring`

A pack's own contribution to the runtime's authoring JSON Schema. A primitive's `catalog.description` — or the root schema's `.describe()`, which `definePrimitive` copies onto the catalog when `description` is omitted — is the `$def` description. `describe` ($def id to description) still names shared defs such as `tone`, and overrides a catalog description on conflict:

```ts
definePrimitive({
  type: 'kpi',
  catalog: {
    type: 'kpi',
    description: 'A single measured value.',
    // …
  },
  // …
});

definePrimitivePack({
  id: 'metrics',
  primitives: […],
  authoring: { describe: { tone: 'How strongly to read the value.' } },
});
```

A runtime composing several packs merges every pack's `authoring` into one options object before building the schema, so no host hand-merges each pack's `describe` itself. The runtime's own `authoring` option is applied last and wins on conflict.

`groups` titles sets of this pack's primitive types for an [index catalog](authoring.md#an-index-then-lookups), in the order they are listed. At `definePrimitivePack`, a group naming a type the pack does not register throws `UNKNOWN_PRIMITIVE_TYPE`, and a type in two groups `DUPLICATE_PRIMITIVE_TYPE`; a type in no group is listed under "Uncategorized" (`UNCATEGORIZED_GROUP_TITLE`). That title is reserved: using it, or a title twice in one pack, throws `INVALID_PACK_GROUPS`. Groups belong to the pack, not the primitive, so a primitive reused in another pack brings no heading with it.

### Stating what a refinement checks

JSON Schema cannot express a Zod refinement, so the authoring schema drops every `.refine`, `.superRefine`, `.check(z.refine(…))`, and `z.custom`, and an agent learns the rule only from a description it reads. `customChecksOf` from `@elastic/isomer-sdk/testing` returns each custom check reachable from a schema, as the object Zod holds, so a test can hold every one to a stated rule. Record the rule when you make the check:

```ts
import { authoringSchemaSubset, buildAuthoringJsonSchema } from '@elastic/isomer-sdk';
import { customChecksOf } from '@elastic/isomer-sdk/testing';

// Filled by the helpers the pack makes its checks with.
declare const ruleOf: WeakMap<object, string>;

const authoring = buildAuthoringJsonSchema(myPackPrimitives);
const schemas = new Set(myPackPrimitives.map(({ schema }) => schema));

it.each(myPackPrimitives)('$type states its checks', ({ type, schema }) => {
  const stated = JSON.stringify(authoringSchemaSubset(authoring, [type]));
  const checks = customChecksOf(schema, { skip: (nested) => schemas.has(nested) });
  for (const check of checks) {
    expect(stated).toContain(ruleOf.get(check));
  }
});
```

`skip` stops the walk at another primitive's schema, which is checked on its own. The slides pack's `src/stated_rules.test.ts` is a complete version.

## `inputBudget`

The [input budget](composition.md#the-input-budget) a pack's compositions need, where it is larger than the default: a chart pack whose nodes carry their data inline reaches 20,000 values long before a dashboard of them is large.

```ts
definePrimitivePack({ id: 'charts', primitives: […], inputBudget: { values: 250_000 } });
```

A runtime takes, per limit, the largest any of its packs declares and never less than the default, so its budget grows with the packs it registers and a pack cannot lower another's. The type is `PackInputBudget`, the same fields as the validator's `InputBudget`. A host's own `inputBudget` replaces the limits it sets. Each declared limit is a positive integer, or `definePrimitivePack` throws `INVALID_INPUT_BUDGET`.

## `version`

A pack's schema version is a positive integer, `1` unless the pack says otherwise; anything else makes `definePrimitivePack` throw `INVALID_PACK_VERSION`, and what comes back always carries it. Raise it when a composition written against the previous version would no longer mean the same thing. A runtime stamps the versions a composition was written against into its [`packVersions`](composition.md#pack-versions) and refuses one stamped with a version above the pack it holds. Nothing migrates a composition from one version to the next yet.

## The theme a pack requires

A pack's nodes are drawn inside a frame, and `PrimitivePack<TTheme>` is where the pack states the palette that frame must supply. `TTheme` is `definePrimitivePack`'s type argument. Omit it and the pack is `PrimitivePack<unknown>`, which is also what bare `PrimitivePack` means: requires nothing, fits any runtime. A pack that needs a frame to carry tokens names the bound at the definition:

```ts
export const elasticPack = definePrimitivePack<SnapshotTheme>({
  id: 'elastic',
  primitives: […],
});
```

A runtime resolves `TTheme` from its packs and requires every frame in its map to supply it, which is why packs wanting different palettes belong in different runtimes. [Frame](frame.md) has the failure mode and the error message it produces. A slot that must hold packs of every palette, such as the runtime's own fields, is `AnyPrimitivePack`.

## The nodes a pack defines

`PrimitivePack`'s second type argument is the union of the nodes the pack defines. Declare it beside the theme, as the hand-written union the pack already keeps:

```ts
export const elasticPack = definePrimitivePack<SnapshotTheme, ElasticNode>({
  id: 'elastic',
  primitives: […],
});
```

`PackNode<typeof elasticPack>` reads it back, and over a union of packs it is the union of their nodes. A pack that declares none reads `PrimitiveNode`. A host uses it to type the compositions it writes by hand, such as a view's `build`, an example, or a fixture, so the compiler checks each node literal against its primitive: an unknown `type`, a misspelled or missing field, or a field of the wrong type is an error at the field.

```ts
type HostNode = PackNode<typeof slidesPack | typeof chartsPack>;

defineView({
  id: 'service.health',
  title: 'Service health',
  answers: ['How is the service doing?'],
  build: async ({ context }): Promise<Composition<HostNode>> =>
    buildHealth(await load(context)),
});
```

Annotate `build`'s return type. Without it, `defineView` infers the node type from what `build` returns, which accepts anything.

The runtime's own boundaries, `validate`, `parse`, each surface's `render` and `renderNode`, and the view registry, take `PrimitiveNode`. Any `Composition` a host holds can be rendered, and a typed one fits them as it is.

## What a pack does not decide

Not the document. [Frame](frame.md) is a separate value a host passes to the runtime, so a pack is purely additive: composing two packs composes their node types and nothing else.

Not composition, either. Duplicate types across packs, renderer overrides, and which frame surrounds a given render are all the assembly layer's, because only it sees the whole set. `composePacks(packs)` is the structural owner of the flattened `definitions` array the schema cache keys on; hold that array rather than `packs.flatMap(…)` per call. It throws on a node type or enhancement id claimed by two packs, naming every offender in one message.

## Keeping the registry honest

A pack keeps two hand-written lists, the registry array and its body-node union, and nothing in the type system relates either to the directory they describe. A primitive missing from **both** leaves them agreeing with each other, so it compiles and every other test passes while the primitive is unreachable.

`assertPackRegistrationComplete` reads the directory and fails on that case:

```ts
import { assertPackRegistrationComplete } from '@elastic/isomer-sdk/testing';

it('registers every primitive directory', async () => {
  await assertPackRegistrationComplete({
    primitivesDir: new URL('./primitives/', import.meta.url),
    registered: myPackPrimitives,
  });
});
```

It reports the folder, the export to import, and the reminder to extend the union, so the failure carries its own fix. Pass `ignore` for subdirectories that hold no primitive.

Pair it with a type-level assertion that the two lists agree, which belongs in a test file because a test is outside the build graph. Assert against the union the pack declares, so the declaration is checked too:

```ts
type Registered = ExampleNode<
  (typeof myPackPrimitives)[number]['examples'][number]
>;
type Declared = PackNode<typeof myPack>;
type Assert<T extends true> = T;
type _A = Assert<[Registered] extends [Declared] ? true : false>;
type _B = Assert<[Declared] extends [Registered] ? true : false>;
```

`ExampleNode` unwraps a named example to its node. Tuple-wrap both sides so neither distributes over the union. Between the two checks, a primitive cannot be half-registered: the directory check catches what is absent from both lists, the type assertion catches what is in one but not the other.

## Why it is shaped this way

**The theme requirement is a phantom property, not a method.** `PrimitivePack<TTheme>` carries `readonly __theme?: (theme: TTheme) => void`, never present at runtime and never read. A property rather than a method, so `strictFunctionTypes` checks it contravariantly. A method signature is bivariant, which would let a pack needing richer tokens sit in a slot supplying fewer and then read a field nothing supplies, the exact failure the marker exists to prevent.

**`AnyPrimitivePack` is `PrimitivePack<never>`.** `never` is assignable to every requirement, so it accepts every pack. The node marker, `readonly __node?: TNode`, is covariant, so a pack that declares its nodes fits there too.

**The runtime does not type its compositions with the packs' nodes.** Typing every surface, `validate`, `parse` and the view registry with the union compiles, but no `Composition` typed `PrimitiveNode` fits it: what `parse`, `toComposition`, `exampleNodes`, a store or a JSON file hands a host is that type, so each would need a cast or a second `parse`. A container may also type its children with its own pack's nodes while its schema admits any registered node, as `slideFrame` does, so a chart inside a slide frame validates but would not compile. A host opts in where it writes compositions itself, through `PackNode`.

**Registration is a check, not a generator.** The registry stays hand-written and readable, there is no config file or build step to learn, and the authoring fronts need no generation either: `buildJsxShim` derives the JSX API from the registry array at runtime. Deriving the union from the registry in _source_ does not compile, since container primitives import the content-node alias and inferring the registry's type closes that cycle (`TS7022`).

## Next

[Primitives](primitives.md) · [Frame](frame.md)
