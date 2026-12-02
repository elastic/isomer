# Runtime instructions

Read the [root instructions](../../AGENTS.md) first.

## Read before changing

- Assembly or overrides: [Runtime](../../docs/runtime/runtime.md), especially [Construction order](../../docs/runtime/runtime.md#construction-order), and [Renderer overrides](../../docs/runtime/renderer-overrides.md).
- Surface output or diagnostics: [Surfaces](../../docs/runtime/surfaces.md), especially [Validation posture](../../docs/runtime/surfaces.md#validation-posture) and [Warnings are per surface](../../docs/runtime/surfaces.md#warnings-are-per-surface).
- Snapshot geometry or pages: [Snapshot boundary](../../docs/runtime/surfaces.md#a-snapshot-stops-at-markup-and-a-stylesheet) and [Frame](../../docs/runtime/frame.md).
- Views or mounted enhancements: [View registry](../../docs/runtime/view-registry.md), [React surface](../../docs/runtime/surfaces.md#react-returns-content-not-a-document), and [Embedding](../../docs/runtime/embedding.md).

## When changing this area

Check changed assembly across inventory, validation, authoring context, and output without imposing uniform surface semantics. Identify resource ownership before adding lifecycle behavior.

## Evidence required

Use a minimal pack/frame to exercise affected `render`/`renderNode` paths, validation modes, and frame/adapter presence or absence. For enhancement lifecycle changes, check mounted remount, option-change, and cleanup behavior.
