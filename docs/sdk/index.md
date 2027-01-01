---
navigation_title: SDK
description: "The contracts every Isomer package is written against: primitives, packs, composition, validation, dispatch, envelopes, URL trust, authoring, and the conformance harness."
---

# Isomer SDK

`@elastic/isomer-sdk` is the machinery every other Isomer package is built from. It owns two contracts — what a primitive is, and what a pack is — plus the `Composition` schema, the validator, the dispatcher, the envelopes for four of the six surfaces, the URL trust policy, the agent-authoring toolkit, and the pack test harness.

It composes nothing. Turning packs into a runtime is `@elastic/isomer-runtime`'s job; supplying primitives and renderers is a pack's. This package is what both are written against.

```mermaid
flowchart TD
    SDK["isomer-sdk<br/>contracts · schema · dispatch · renderers"]
    Packs["Primitive packs<br/>definePrimitive · definePrimitivePack"]
    Runtime["isomer-runtime"]
    Host[Host]
    SDK --> Packs
    SDK --> Runtime
    Packs --> Runtime
    Runtime --> Host
```

## Who reads this

Pack authors, mostly. If you are writing primitives, a theme, or a frame, this is your API. Hosts meet the SDK for the handful of types the runtime does not re-export.

## Start here

| Page | What it covers |
| --- | --- |
| [Quick start](quick-start.md) | A primitive and a pack from scratch, rendering on four of the six surfaces |
| [Primitives](primitives.md) | The primitive contract: schema, catalog, renderers, and the optional hooks |
| [Packs](packs.md) | The pack contract: declared surfaces, enhancements, picture types |
| [Composition and validation](composition.md) | `Composition`, schema composition, validate vs parse, JSON Schema |
| [Dispatch](dispatch.md) | How a node reaches its renderer, and what happens when one is missing |
| [Rendering](rendering.md) | The envelopes, the HTML renderer, style adapters, enhancements |
| [Slack](slack.md) | How the Slack envelope fits a payload, sections and layouts, and blocks Isomer does not model yet |
| [Frame](frame.md) | The document contract a `snapshot` render is drawn inside |
| [URL trust](url-trust.md) | The one policy every URL-bearing field goes through |
| [Authoring](authoring.md) | JSX and agent prompt assembly |
| [API reference](api.md) | Every entry point and what it exports |
| [Migrating from 0.7](migrating-0.8.md) | What 0.8 moves from the root entry to `./assembly` and `./studio` |
| [Migrating from 0.6](migrating-0.7.md) | What 0.7 changes in Slack output, and the name it removes |
| [Migrating from 0.4](migrating.md) | What replaces each name 0.5 removed, and the move from `dist/` to `lib/` |

## Entry points

Eleven entry points, split by what a consumer is willing to load:

| Entry | Pulls in | Typical consumer |
| --- | --- | --- |
| `.` | zod and React; in Node also the GFM parser and serializer, which a bundle of the root alone leaves out | pack authors — primitive and pack contracts, renderer helpers |
| `./assembly` | zod, React, and the GFM parser and serializer | whoever builds a runtime from packs — dispatcher, validator, parser, schema builders |
| `./studio` | nothing; types alone | a pack's `isomer-studio.config.ts` |
| `./schema` | zod | pack schemas without React or a DOM |
| `./html` | React, `react-dom/server`, and a JavaScript parser | the HTML surface, a pack's HTML entry |
| `./text` | nothing | text envelopes |
| `./markdown` | zod and the GFM parser and serializer | markdown envelopes and formatting |
| `./slack` | zod and the GFM parser and serializer | Block Kit types, limits, asset collection |
| `./react` | React | React content helpers and dispatcher context |
| `./author` | React | JSX front end, agent prompts |
| `./testing` | Node built-ins | pack conformance harness |

A Slack bot or an MCP server can use the surface-specific subpaths without loading a DOM renderer. Neither the root nor `./assembly` loads a DOM renderer.

## Package facts

```sh
npm install @elastic/isomer-sdk react zod
```

`zod` and `react` are required peers. `react-dom` is optional and needed by `./html`. The GFM parser and serializer (`mdast-util-from-markdown`, `mdast-util-to-markdown`, `mdast-util-gfm`, `micromark-extension-gfm`) and `acorn` are ordinary dependencies, installed with the package. The ESM build imports the GFM packages; the CommonJS build carries them bundled in one file, so Node loads them as one module instead of about 160 ES modules. Upgrading or overriding the installed GFM packages doesn't change that copy: a fix to one of them reaches Node through an SDK release built with it. It ships ESM for bundlers under `lib/esm` and CommonJS, which Node loads by `require` and by `import`, under `lib/cjs`, with `typesVersions` so a `Node10` resolver finds each subpath's types. Only `./testing` touches Node built-ins. On Node it needs 22.13.0 or later. A bundler takes the ESM through the `module` export condition, which sits ahead of `node`. esbuild drops `module` when it is given its own `conditions`, so an esbuild build for a Node target that states them adds `module` to keep the ESM, or it bundles the CommonJS build, whose names an `export *` does not carry; a resolver that adds stated conditions to its defaults, as `@rollup/plugin-node-resolve` adds `exportConditions`, needs no entry for it. The SDK must not import the runtime.
