# Migrating from 0.7 to 0.8

0.8.0 renames the composition's discriminator from `view` to `composition`, so "view" names only a [registered view](../runtime/view-registry.md). A stored 0.7 composition does not validate until its root `type` is rewritten.

## The discriminator is `composition`

`Composition.type` is `'composition'`. `validate`, `parse`, and every validating surface refuse `type: 'view'` with `type must be "composition"`; nothing accepts the old value.

Only the root `type` changes. Body nodes, `version`, `packVersions`, and `meta` are untouched, so a stored composition upgrades with one field:

```ts
const upgraded =
  stored.type === 'view' ? { ...stored, type: 'composition' } : stored;
```

The JSX root is still `<Composition>`, and a primitive whose type becomes the component `Composition` is still refused.

## Output that changes

- **Authoring.** The authoring JSON Schema's default `title` is `Composition`, and its description calls the root a composition. `buildAuthoringPrompt` defaults its heading to `# Composition authoring`, and each profile's intro says "composition" where it said "view". A host whose tests pin prompt text sees these diffs; pass `heading` and `intro` to keep your own.
- **Accessible name.** The default `aria-label` of the HTML surface's root, and of the React surface's wrapper, is `Composition`. It applies only when a composition has neither `meta.ariaLabel` nor a `title`; pass `defaultAriaLabel` to keep another.

## Renamed

| 0.7 name | In 0.8 |
| --- | --- |
| `HTMLStyleAdapter.collectViewStyles` | `HTMLStyleAdapter.collectCompositionStyles`, with the same arguments |
