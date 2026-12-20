# Migrating from 0.6 to 0.7

0.7.0 changes what `renderSlackEnvelope` posts and removes one name from `@elastic/isomer-sdk/slack`. A 0.6 `Composition` stays valid, and no other surface's output changes.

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
