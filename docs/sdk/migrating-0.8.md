# Migrating from 0.7 to 0.8

A 0.7 `Composition` stays valid, and no surface's output changes.

## Slack assets and index groups move to the primitive

Whether a primitive is a picture Slack uploads, and which heading an index catalog lists it under, are now declared on its definition. `definePrimitivePack` no longer takes `slackAssetTypes`, and `authoring.groups` is a list of titles alone.

0.7:

```ts
export const chart = definePrimitive({
  type: 'chart',
  catalog: { type: 'chart', description: 'A chart.', purpose: '…', … },
  …
});

export const metricsPack = definePrimitivePack({
  id: 'metrics',
  primitives: [chart, note],
  slackAssetTypes: ['chart'],
  authoring: {
    describe: { chart: 'A chart.', tone: 'How strongly to read the value.' },
    groups: [
      { title: 'Charts', types: ['chart'] },
      { title: 'Text', types: ['note'] },
    ],
  },
});
```

0.8:

```ts
export const chart = definePrimitive({
  type: 'chart',
  catalog: { type: 'chart', group: 'Charts', description: 'A chart.', purpose: '…', … },
  slackAsset: true,
  …
});

export const metricsPack = definePrimitivePack({
  id: 'metrics',
  primitives: [chart, note], // note's catalog has group: 'Text'
  authoring: {
    describe: { tone: 'How strongly to read the value.' },
  },
});
```

- **`slackAssetTypes` becomes `slackAsset: true` on each picture's definition.** The built pack still carries `slackAssetTypes`, collected from the definitions, so a runtime and the Slack dispatcher read it as before.
- **A group's `types` become each primitive's `catalog.group`.** The built pack's `authoring.groups` is still `{ title, types }[]`, built from them, so `getAuthoringContext().groups` reads as before. Titles come in order of first appearance and types in `primitives` order; to fix the title order, pass every group title in `authoring.groups: ['Charts', 'Text']`. A missing, unused, or repeated title throws `INVALID_PACK_GROUPS`, as `Uncategorized` still does.
- **`authoring.describe` names only shared `$defs`.** A primitive's description is its `catalog.description`; a `describe` entry naming one of the pack's primitives throws `INVALID_PACK_AUTHORING`. The runtime's own `authoring.describe` may still override any `$def`.
- **`PrimitivePackInput.authoring` is a `PackAuthoringInput`.** `PackAuthoringOptions` is now the built pack's `authoring`, with the derived groups.

[Packs](packs.md#authoring) has the full contract.
