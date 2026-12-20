# Elastic Charts engine instructions

Read the [root instructions](../../AGENTS.md) and the [charts pack instructions](../isomer-primitives-charts/AGENTS.md) first.

## Read before changing

- What the engine takes from the Scene, its events and its gaps: [Elastic Charts engine](../../docs/charts-elastic/index.md).
- The Scene and selections: [Scene](../../docs/primitives/charts/scene.md).

## When changing this area

Source imports only `@elastic/isomer-primitives-charts/scene`: never the schemas, a formatter, or the resolver. The one exception is `src/studio.ts`, the `./studio` entry's Studio preset, which builds the charts pack with this engine's renderers from the pack's root entry, never a path into it, and draws nothing itself. Feed every string and color from the Scene, and print tick labels through `formatAxisValue`, except a time axis with `twoRows`, which Elastic Charts' multi-layer axis labels as Lens's; where Elastic Charts cannot take a value from it, record the gap in the docs' tolerance table rather than deciding it here. Kibana defaults (theme, styles, legend sizes) come from Kibana's source, cited where they are ported. The xy legend (`src/charts/xy/legend.tsx`) copies Elastic Charts' legend markup and classes; recheck it against Elastic Charts' legend components when bumping `@elastic/charts`. `./node` draws the same specs on Node with `@elastic/charts/headless`. `./engine` is what another Elastic Charts drawing of a Scene builds on, and `./testing` the checks every static drawing with Elastic Charts runs; keep Playwright out of both, so pass its `test` and `expect` in.

## Evidence required

Draw the affected example Scenes, and every schema example through `resolveChart`, in jsdom and read Elastic Charts' `DebugState` (or the page, for the metric chart): strings and colors equal the Scene's, and tick labels equal `formatAxisValue`'s, except on a time axis with `twoRows`. Events from engine callbacks equal `chartEventExamples` or other expectations built from the node's data, not from this package. The event parity test (`src/parity.test.ts`) runs over every example, so a new gesture needs a case there. `src/node.test.ts` draws every example with the Node renderer and holds its `DebugState` to the Scene, and `e2e/look.spec.ts` holds its picture to the browser renderer's.
