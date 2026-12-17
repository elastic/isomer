---
navigation_title: Runtime
description: Assembles packs and frames into a validator, a parser, the render surfaces, a view registry, and the authoring context.
---

# Isomer runtime

`@elastic/isomer-runtime` turns primitive packs into a working runtime. You give it a vocabulary (packs) and, optionally, the documents it may draw (frames); it gives you a validator, a parser, six render surfaces, a view registry, and the payload an agent authors against.

It renders nothing itself. Primitives, renderers, themes, and frames come from packs and theme packages; the composition schema, dispatcher, and envelopes come from [`@elastic/isomer-sdk`](../sdk/index.md); data, authorization, and delivery stay with the host. This package holds those pieces in an arrangement that works and refuses the ones that cannot.

```mermaid
flowchart LR
    Packs[Primitive packs<br/>vocabulary] --> Runtime
    Frames[Frames<br/>documents] --> Runtime
    Runtime[createIsomerRuntime] --> Registry[View registry<br/>trusted path]
    Runtime --> Authoring[Authoring context<br/>agent path]
    Registry --> Composition[Composition]
    Authoring --> Composition
    Composition --> Surfaces[react · html · text<br/>markdown · slack · snapshot]
```

## When you need it

Reach for this package when a host has to render the same answer to more than one channel, or when an agent has to compose a composition that a host will then render. A single-surface React app can render a composition through a pack directly; everything else wants a runtime, because the runtime is what keeps one validator, one inventory, and one set of renderers in agreement.

## Start here

| Page | What it covers |
| --- | --- |
| [Quick start](quick-start.md) | A working host, with rendered output on six channels |
| [Runtime](runtime.md) | `createIsomerRuntime`, its options, and what it refuses |
| [Packs](packs.md) | The vocabulary — what a pack contributes and how packs compose |
| [Frame](frame.md) | The document an image is drawn as, and how a render picks one |
| [Surfaces](surfaces.md) | The six render targets and their validation postures |
| [Embedding](embedding.md) | Isolating a rendered composition's CSS inside a host page |
| [View registry](view-registry.md) | Registering product-owned views and requesting them by id |
| [Authoring context](authoring-context.md) | What an agent is handed, and how its output comes back |
| [Renderer overrides](renderer-overrides.md) | Replacing one renderer without forking a pack |
| [API reference](api.md) | Every export, option, and error |

## Package facts

```sh
npm install @elastic/isomer-runtime @elastic/isomer-sdk react react-dom zod
```

`@elastic/isomer-sdk` is a dependency pinned to the same version, so the two install together. `zod`, `react`, and `react-dom` (`>=18 <20`) are peers. `react-dom` is optional, for a host that imports only `./core`; the root entry always constructs the `react` and `html` surfaces, and `html` loads `react-dom/server`. Five entry points, each published as ESM for bundlers and CommonJS, which Node loads: the root; `./core`, the same runtime without `html` and `snapshot`, which loads no `react-dom` for a host where `react-dom/server` cannot run, such as React Native, an edge worker, or a browser bundle (see [API](api.md#the-core-entry)); `./html` and `./snapshot`, which add those surfaces to a `./core` runtime (see [API](api.md#adding-html-and-snapshot)); and `./testing`, which holds the conformance harness a pack's tests use (see [API](api.md#testing)). The root, `./core`, `./html`, and `./snapshot` entries use no Node built-ins, so it runs in a browser, on a server, or in an edge function; `./testing` is Node-only, since it builds on the SDK's `./testing`. On Node it needs 22.13.0 or later, like the SDK. Source lives under `assemble/`, `registry/`, and `surfaces/`.
