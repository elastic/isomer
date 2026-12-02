# Agent tools instructions

Read the [root instructions](../../AGENTS.md) first.

## Read before changing

- Definitions, result semantics, and capability availability: [Agent tools](../../docs/agent-tools/index.md) and [The tools](../../docs/agent-tools/index.md#the-tools).
- Host options, formats, or transport boundaries: [Options](../../docs/agent-tools/index.md#options), [Host formats](../../docs/agent-tools/index.md#host-formats), and [Adapters](../../docs/agent-tools/index.md#adapters).
- Validation or rendering: [Model output is untrusted](../../docs/agent-tools/index.md#model-output-is-untrusted) and [SDK composition checks](../../docs/sdk/composition.md).

## When changing this area

Compare schemas, descriptions, and results with runtime capabilities. For guide changes, read [An index, then lookups](../../docs/sdk/authoring.md#an-index-then-lookups): copy affects agent choices and cost.

## Evidence required

For boundary changes, exercise schemas and handlers with a runtime, covering affected invalid/refused inputs, thrown/reported failures, unavailable capabilities, or format encoding. For description/schema growth, check the existing tool-list, guide, or lookup byte budgets.

Run the module-graph check for dependency-boundary changes.
