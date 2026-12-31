<!-- markdownlint-disable MD033 -->
<p align="center">
  <img src="https://raw.githubusercontent.com/elastic/isomer/main/docs/logo.svg" alt="Isomer" width="96" height="96">
</p>
<h1 align="center">@elastic/isomer-sdk</h1>
<p align="center"><strong>isomer</strong> <i>n.</i> — one formula, many forms; the same composition rendered to every surface.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@elastic/isomer-sdk"><img src="https://img.shields.io/npm/v/@elastic/isomer-sdk.svg" alt="npm version"></a>
  <a href="https://github.com/elastic/isomer/actions/workflows/ci.yml"><img src="https://github.com/elastic/isomer/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/elastic/isomer/blob/main/LICENSE.txt"><img src="https://img.shields.io/badge/License-Elastic%202.0-blue.svg" alt="License: Elastic License 2.0"></a>
</p>
<!-- markdownlint-enable MD033 -->

The contracts every other Isomer package is written against: what a primitive is, what a pack is, the `Composition` schema, the validator and parser, the dispatcher, the envelopes for text, Markdown, Slack, and HTML, the URL trust policy, the authoring front ends, and the pack conformance harness. `@elastic/isomer-runtime` assembles packs into complete render surfaces; hosts own data, authorization, routing, and side effects.

```sh
npm install @elastic/isomer-sdk react zod
```

The latest `main` is published as `@next` (`npm install @elastic/isomer-sdk@next`), a prerelease that `latest` and caret ranges never select; install every Isomer package at `@next` together. See [RELEASING.md](https://github.com/elastic/isomer/blob/main/RELEASING.md#snapshots-under-next).

A primitive is its schema, the copy an agent reads, examples, and one renderer per surface. A pack is a list of primitives.

```tsx
import {
  definePrimitive,
  definePrimitivePack,
  requiredString,
  z,
} from '@elastic/isomer-sdk';

const kpi = definePrimitive({
  type: 'kpi',
  schema: z.object({
    type: z.literal('kpi'),
    label: requiredString(),
    value: requiredString(),
  }),
  catalog: {
    type: 'kpi',
    purpose: 'State one measured value.',
    useWhen: ['A single number answers the question.'],
    avoidWhen: ['Three or more values belong together.'],
    example: { type: 'kpi', label: 'Error rate', value: '0.4%' },
  },
  examples: [{ type: 'kpi', label: 'Error rate', value: '0.4%' }],
  renderers: {
    react: (node) => <p>{`${node.label}: ${node.value}`}</p>,
    text: (node) => `${node.label}: ${node.value}`,
    markdown: (node) => `**${node.label}**: ${node.value}`,
  },
});

export const metricsPack = definePrimitivePack({
  id: 'metrics',
  primitives: [kpi],
});
```

`react`, `text`, and `markdown` are mandatory, which is what makes every composition degrade. `slack` is optional and falls back through Markdown. There is no `snapshot` renderer: the `snapshot` surface reuses `react`. Hand the pack to `createIsomerRuntime` from `@elastic/isomer-runtime` and every surface renders it.

## Upgrading

0.8 splits the root entry by who imports it: building a runtime moved to `./assembly` and the Studio config types to `./studio`. [Migrating from 0.7 to 0.8](https://elastic.github.io/isomer/sdk/migrating-0.8) lists each moved name.

0.5 removes internal names from every entry, adds `./schema`, and moves the build from `dist/` to `lib/`. [Migrating from 0.4 to 0.5](https://elastic.github.io/isomer/sdk/migrating) says what replaces each removed name.

## Docs

The [SDK docs](https://elastic.github.io/isomer/sdk/) have the [quick start](https://elastic.github.io/isomer/sdk/quick-start), the [primitive](https://elastic.github.io/isomer/sdk/primitives) and [pack](https://elastic.github.io/isomer/sdk/packs) contracts, [composition and validation](https://elastic.github.io/isomer/sdk/composition), [dispatch](https://elastic.github.io/isomer/sdk/dispatch), [rendering](https://elastic.github.io/isomer/sdk/rendering), [Slack](https://elastic.github.io/isomer/sdk/slack), [frame](https://elastic.github.io/isomer/sdk/frame), [URL trust](https://elastic.github.io/isomer/sdk/url-trust), [authoring](https://elastic.github.io/isomer/sdk/authoring), and the [API reference](https://elastic.github.io/isomer/sdk/api).

## Entry points

| Entry        | Reach for it when                                     |
| ------------ | ----------------------------------------------------- |
| `.`          | Defining primitives, packs, frames                    |
| `./assembly` | Building a runtime from packs: dispatch, validation   |
| `./studio`   | Typing an `isomer-studio.config.ts`                   |
| `./schema`   | Defining pack schemas without React or a DOM          |
| `./html`     | Rendering HTML, writing a style adapter               |
| `./text`     | Text envelopes                                        |
| `./markdown` | Markdown envelopes and formatting                     |
| `./slack`    | Block Kit types, limits, asset collection             |
| `./react`    | React content helpers and dispatcher context          |
| `./author`   | JSX front end, agent prompts                          |
| `./testing`  | Pack conformance harness                              |

`zod` and `react` are required peers. `react-dom` is optional and needed only by `./html`. Full reference: [API reference](https://elastic.github.io/isomer/sdk/api#entry-points).

## License

Source available under the Elastic License 2.0 (SPDX: `Elastic-2.0`). See [LICENSE.txt](LICENSE.txt).
