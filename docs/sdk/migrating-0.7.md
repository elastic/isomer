# Migrating from 0.6 to 0.7

0.7.0 changes what `renderSlackEnvelope` posts and narrows three `@elastic/isomer-sdk` APIs. A 0.6 `Composition` stays valid, and no other surface's output changes.

## Slack blocks are posted as rendered

The envelope no longer arranges a message. It posts the blocks the renderers return, in their order and shape, and only fits them to Slack's limits ([How Slack output is fitted](rendering.md#how-slack-output-is-fitted)). A host whose tests pin Slack output sees these diffs:

- **No dividers added.** 0.6 put a `divider` before every `header` and `actions` block that did not start the message or follow a divider.
- **No spacers added.** 0.6 put a section holding a single space between consecutive content blocks, and between a content block and such a divider.
- **No merged field sections.** 0.6 packed consecutive sections of one field each into sections of up to `fieldsPerSection` fields, Slack's two-column grid. Each now stays its own block.
- **No spacers to drop.** 0.6 dropped its spacers first when a message passed `blocksPerMessage`. The block budget now starts with layouts, then truncates.

A pack that wants a divider returns a `divider` block from its `slack` renderer where it wants one. A pack that wants fields side by side returns one section with `fields`.

## Removed from `./slack`

| 0.6 name | In 0.7 |
| --- | --- |
| `SlackDataVisualizationBlock` | `SlackBlockOf<'data_visualization'>` |

## `unmodeledSlackBlock` refuses a type Isomer models

A call whose literal `type` names a block Isomer models, such as `unmodeledSlackBlock({ type: 'divider' })`, no longer compiles; in 0.6 it was deprecated. Return the block without `unmodeledSlackBlock`, so the envelope fits it. A `type` that is not a literal still compiles, and `slackLimitProblems` and the conformance case `wraps only Slack blocks Isomer does not model` still report it ([Slack blocks Isomer does not model yet](rendering.md#slack-blocks-isomer-does-not-model-yet)).

## A pack's `surfaces` is checked

`definePrimitivePack` throws `INVALID_SURFACE_NAME` when `surfaces` lists `react`, `text`, `markdown`, `snapshot`, or `native`, or a name that is not a letter followed by letters, digits, `_`, or `-`. 0.6 typed `surfaces` as `'slack'[]`, so only a pack that is not type-checked can hit this: list `slack` and the names of [registered surfaces](dispatch.md#registered-surfaces) only ([Packs](packs.md)).
