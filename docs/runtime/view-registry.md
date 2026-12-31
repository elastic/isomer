# View registry

A registered view is a product-owned golden path: a stable id, the questions it answers, a typed input, and a builder that turns host data into a composition. It is the trusted way to get a `Composition` — host code writes it, and the input is schema-gated before that code runs. The untrusted way is [an agent composing one](authoring-context.md), which arrives through `runtime.parse` instead.

```ts
import { defineView } from '@elastic/isomer-runtime';
import { z } from 'zod';

export const serviceHealthView = defineView({
  id: 'observability.serviceHealth',
  title: 'Production service health',
  description: 'Summarizes service health, latency, and recent deploy risk.',
  answers: [
    'Are my services healthy right now?',
    'Did the latest deploy affect latency?',
  ],
  input: z.object({
    environment: z.string().optional().describe('Environment, e.g. "prod".'),
    range: z.string().optional().describe('Time range, e.g. "last 24h".'),
  }),
  build: async ({ context, input }) =>
    buildComposition(await load(context, input)),
});
```

## Registering

Views reach a runtime two equivalent ways — at construction, or afterwards:

```ts
createIsomerRuntime({ packs, views: [serviceHealthView] });
runtime.viewRegistry.register(serviceHealthView);
```

Registering the same id twice throws. Registering after construction is expected, not a workaround: a host may build views per request or load them from a store, and [the authoring context](authoring-context.md) reads the list live for exactly that reason.

The runtime's host context comes from `views` or from the factory, never from a later `register`. A runtime built without either has an `unknown` context, and `register` refuses a view that builds with a narrower one, since `request` would hand it whatever it was given. A host that registers its views later names the context on the factory, as [Runtime](runtime.md#typing-the-host-and-render-contexts) shows:

```ts
const runtime = createIsomerRuntimeFor<Session>()({ packs });
runtime.viewRegistry.register(serviceHealthView); // builds with a Session
```

`defineView` takes `build({ context, input })` and defaults `description` to `title`. Declaring a Zod `input` lets TypeScript derive `build`'s `input` type from the schema, so the two cannot disagree.

## Requesting

```ts
const { view, composition, validation } = await runtime.viewRegistry.request(
  'observability.serviceHealth',
  hostContext,
  { environment: 'prod', range: 'last 24h' }
);
```

The sequence is short and the order matters:

1. Look up the id — an unknown one throws `IsomerError` with `UNKNOWN_VIEW`.
2. Refuse input over [the input budget](../sdk/composition.md#the-input-budget), or not plain data, with `RegisteredViewInputError`, whose one error has the code `INPUT_OVER_BUDGET` or `INPUT_NOT_PLAIN_DATA`. What passes continues as the plain copy the check built, so the schema and the builder never read the original.
3. If the view declared an input schema, parse that copy through it; a view without one receives the copy itself. This happens **before** the builder runs, so bad input fails as a typed error rather than as something opaque from inside composition-building code.
4. Await the builder. A view may fetch; `context` is whatever the host passes — a session, a request, a services bundle — and this package never inspects it.
5. Validate the built composition and return the copy validation checked alongside the result, so `composition` is what `validation` describes. Only a composition the budget or the schema refuses comes back as built.

Validation here is **reported, not enforced**. `request` hands back a `ValidationResult` and lets the caller decide; enforcement is the [surfaces'](surfaces.md) job, and doing it in both places would mean doing it inconsistently.

## Input errors

```ts
await runtime.viewRegistry.request('checkout.snapshot', ctx, { range: 42 });
// throws RegisteredViewInputError
//   .code → 'VIEW_INPUT_INVALID'
//   .viewId → 'checkout.snapshot'
//   .errors → [{ path, message, code? }]
```

Catch it by `name` and `code`, or by import: `RegisteredViewInputError` is exported from the package entry.

## Examples

A view whose input is an id, or anything else its schema can't invent, can list known-good inputs, such as fixtures, as `examples`:

```ts
defineView({
  id: 'investigation.run',
  title: 'Investigation run',
  answers: ['Where does this investigation stand?'],
  input: z.object({ investigation_id: z.string().min(1) }),
  examples: [
    {
      name: 'Gathering evidence',
      group: 'Running',
      input: { investigation_id: 'fixture-1' },
    },
    {
      name: 'Root cause found',
      group: 'Finished',
      input: { investigation_id: 'fixture-2' },
    },
  ],
  build: async ({ context, input }) => buildRun(await loadRun(context, input)),
});
```

`register` checks each example's `input` as `request` checks a request's: against the input budget, then the view's schema, and refuses one JSON can't express, such as a `bigint`, since hosts list and edit examples as JSON. One that fails throws `RegisteredViewInputError`, with each error's `path` under `examples[<index>].input`, and a `name` used twice throws `IsomerError` with `DUPLICATE_VIEW_EXAMPLE`; either way the view is not registered. The summary carries the plain copies the budget built, as `examples`, absent when the view declares none. `group` is a heading to list an example under, such as where a run stands.

An example is a valid input, not a promise that `build` succeeds on it: that depends on the `context` and the data behind it. The [Studio](../studio/index.md#views) offers a view's examples in a picker and opens on the first, and `isomer-studio check` requests every one.

## What an agent sees

`list()` and `get(id)` return summaries — id, title, description, answers, any [examples](#examples), and an `inputSchema` projected from the Zod input to draft-2020-12 JSON Schema. The projection describes what a caller sends: it carries each `.describe()` text, and a `.default()` field is optional and carries its `default`. The projection runs once, at `register`; every read hands back that summary. That projection is why a view declares its input once: the same schema gates the request and describes it to a model, so the two can never drift.

A view with no input schema is legal; its input passes through unvalidated and its summary carries no `inputSchema`.

## Next

[Authoring context](authoring-context.md) for the other path into a composition · [Surfaces](surfaces.md) for what happens after
