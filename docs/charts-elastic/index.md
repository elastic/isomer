---
navigation_title: Elastic Charts engine
description: SceneRenderers that draw chart Scenes with Elastic Charts, in the browser and on a server, as Kibana draws its panels.
---

# Elastic Charts engine

`@elastic/isomer-charts-elastic` draws [chart Scenes](../primitives/charts/scene.md) with [Elastic Charts](https://github.com/elastic/elastic-charts), the library Kibana draws its panels with, so a chart looks like the Kibana panel it came from. It has a `SceneRenderer` for the browser, which draws the `metric`, `xy`, `partition`, `heatmap`, `gauge` and `tagCloud` kinds, and one for [Node](#drawing-on-a-server), which draws them all but `tagCloud`; there the charts pack draws its [fallback](../primitives/charts/rendering.md#choosing-a-renderer). The charts pack draws a [`legacyMetric`](../primitives/charts/legacy-metric.md) and a table itself, as Kibana does.

## Install

```sh
npm install @elastic/isomer-charts-elastic @elastic/charts moment moment-timezone react react-dom zod
```

`@elastic/charts`, React and React DOM are peer dependencies, so a host shares its own copy. `@elastic/charts` is supported from 74.0.0; `ELASTIC_CHARTS_VERSION` is the release the engine is tested against. React is peered at `^18.0.0`, because `@elastic/charts` peers React 18. On Node the engine needs 22.13.0 or later.

## Drawing in the browser

```ts
import { createElasticChartsRenderer } from '@elastic/isomer-charts-elastic';
import '@elastic/charts/dist/theme_light.css';

const renderer = createElasticChartsRenderer();
renderer.render(scene, { environment: 'browser', nodeId: node.id, onEvent });
```

Pass the renderer to the charts pack in `createChartsPack({ sceneRenderers })` ([Rendering](../primitives/charts/rendering.md)).

The page needs Elastic Charts' stylesheet for the Scene's scheme, `theme_light.css` or `theme_dark.css`; without it a chart measures zero and draws nothing. The root entry also exports:

- `elasticChartsStylesheet()`: the engine's own rules, for the few elements it draws beside Elastic Charts' (a metric's secondary text, legend filter buttons, annotation swatches, an empty chart's note). Through the runtime, the pack emits them; a host that draws the `react` surface itself ships it beside `chartsStylesheet()`.
- `ELASTIC_CHARTS_HOST_RULES`: what Elastic Charts' stylesheet expects of the page, which EUI's global styles give it in Kibana. Load it after Elastic Charts' stylesheet on a page without Kibana's styles.
- `ELASTIC_CHARTS_STYLESHEET_FILES`: Elastic Charts' component styles for each color mode (`theme_only_light.css`, `theme_only_dark.css`), then the host rules, in the form a Studio config's `stylesheetFiles` takes.

A chart in a shadow root needs these styles inside that root, and Elastic Charts' stylesheet on the document too, since Elastic Charts portals its xy tooltip to `document.body`.

## In Isomer Studio

`@elastic/isomer-charts-elastic/studio` exports `elasticChartsStudio`, a [Studio preset](../studio/config.md#presets): the charts pack's preset with every chart preview drawn by Elastic Charts.

```ts
import { elasticChartsStudio } from '@elastic/isomer-charts-elastic/studio';

export default defineStudioConfig({ presets: [elasticChartsStudio] });
```

React previews draw live with the browser renderer, in the Studio's color mode. HTML and Snapshot previews, PNGs and `check` draw with the Node renderer, which needs no DOM, so it runs in the browser too; a tag cloud is its summary there. The preset loads `ELASTIC_CHARTS_STYLESHEET_FILES`.

## Drawing on a server

`@elastic/isomer-charts-elastic/node` draws static markup on Node, for a server that makes an image:

```js
const { readFileSync } = require('node:fs');
const {
  ELASTIC_CHARTS_HOST_RULES,
  createElasticChartsNodeRenderer,
} = require('@elastic/isomer-charts-elastic/node');
const {
  chartsFrame,
  createChartsPack,
} = require('@elastic/isomer-primitives-charts');
const { createIsomerRuntime } = require('@elastic/isomer-runtime');

const runtime = createIsomerRuntime({
  packs: [
    createChartsPack({ sceneRenderers: [createElasticChartsNodeRenderer()] }),
  ],
  frames: { charts: chartsFrame },
});

const elasticChartsCss = readFileSync(
  require.resolve('@elastic/charts/theme_only_light.css'),
  'utf8'
);
const input = runtime.surfaces.snapshot.render(composition, { theme: 'light' });
const page = {
  ...input,
  css: `${elasticChartsCss}\n${ELASTIC_CHARTS_HOST_RULES}\n${input.css}`,
};
```

`createElasticChartsNodeRenderer(options?)` hands the same specs the browser renderer builds to Elastic Charts' [`renderChart`](https://github.com/elastic/elastic-charts/blob/main/docs/docs/docs/headless.mdx), which draws an inline `svg`, with the legend and metric tiles as HTML.

- **Module format.** Node loads the CommonJS builds, so use `require`. `renderChart` and the chart components must come from one copy and one module format of `@elastic/charts`.
- **Stylesheet.** Put Elastic Charts' `theme_only_light.css` or `theme_only_dark.css`, then `ELASTIC_CHARTS_HOST_RULES`, before the `snapshot` result's `css`, as above.
- **Color scheme.** On the `html` surface under `auto`, the renderer draws both schemes and writes each differing color as `light-dark(light, dark)`, so the chart follows the page's `color-scheme`.
- **Fonts.** Without a DOM, Elastic Charts measures text with Inter's widths for printable ASCII. Register Inter with the rasterizer; text in other scripts can overflow or be cut early.
- **Interaction.** Static markup has no tooltips, hover, brushing or legend actions, and raises no events.
- **Cost.** Drawing is synchronous: a chart at the pack's whole [input budget](../sdk/packs.md#inputbudget) takes about two thirds of a second, so draw in a worker or a render service. Elastic Charts logs its data warnings to the console on every render.

## What it draws

Text, colors and order are the Scene's; ticks, domains, stacks and point density are Elastic Charts', computed from the intent the Scene states, as Kibana hands them over. Tick labels print through `formatAxisValue`, except a time axis with `twoRows`, which Elastic Charts labels on two rows as Lens does ([Time axis](../primitives/charts/xy-chart.md#time-axis)). The theme, value labels, markers and legend follow Kibana's charts plugin. With `debugState: true`, or `window._echDebugStateFlag` set as Kibana's functional tests set it, Elastic Charts writes its `DebugState` to the chart.

A primitive's `link` is drawn around the renderer, not inside the chart.

## Events

With `onEvent` and a node id, a gesture raises the event of the Scene part it lands on, through the Scene's [selections](../primitives/charts/scene.md#selections-and-events).

| Gesture                                            | Event                                               |
| -------------------------------------------------- | --------------------------------------------------- |
| Click a bar, point or area vertex                  | `datum`; `category` when the node offers no `datum` |
| Click the plot away from a mark                    | `category`: the x position the click falls in       |
| Drag along a continuous x axis                     | `brush`                                             |
| "Filter for" or "Filter out" beside a legend item  | `legend`, with `negate` for "Filter out"            |
| Click a metric tile                                | `tile`                                              |
| Click a partition slice                            | `slice`                                             |
| "Filter for" or "Filter out" beside a slice legend | `slice`, with `negate` for "Filter out"             |
| Click a heat map cell                              | `cell`                                              |
| Drag across a heat map's time axis                 | `brush`                                             |
| Click a tag cloud word                             | `tag`                                               |

A click on a histogram bucket with no data, or past the last one, raises nothing. Clicking a legend label shows or hides series, as Elastic Charts' legend does, and raises nothing; a hidden series stays hidden when new data reorders the series around it.

## Building another drawing

- `@elastic/isomer-charts-elastic/engine` exports `sceneSpecs(scene, env, options?)`, the Elastic Charts spec elements both renderers draw, and the helpers another Elastic Charts drawing of a Scene builds on: `kibanaBaseTheme`, `ariaDescriptionOf`, `emptyTextOf`, `seriesOf`, `slicesOf` and `TAG_CLOUD_LABEL`. `sceneSpecs` draws a tag cloud without its label, so a static drawing writes the label itself.
- `@elastic/isomer-charts-elastic/testing` holds the checks for such a drawing, beside the charts pack's [static renderer checks](../primitives/charts/rendering.md#testing-a-static-renderer): `debugStateProblems(scene, state)` compares Elastic Charts' `DebugState` with the Scene, and `defineLookSuite(...)` compares the drawing's picture with the browser renderer's in Chromium, given Playwright's `test` and `expect`.

## Known gaps

Where Elastic Charts cannot take a value from the Scene, the drawing differs from it. Pixel layout (margins, label placement, legend width) can differ from other engines within tolerance.

### `xy`

- Bars on a continuous x axis use histogram mode when stacked or the chart's only bar series. Kibana also requires a histogram x, which the Scene does not state, so the two can disagree for bars, and for a line or area alone over a histogram.
- A bar's value label is hidden where it overflows its bar or the chart, as in Kibana.
- Not drawn: legend statistics, `legend.items[].hidden` (series draw until a reader hides them), `currentTime`, `partialBuckets` shading, `interactions.emphasis` and `sync`.
- No gesture raises the `series` target.
- With `legend.size: 'auto'`, an annotation's long label is cut, and a `top` or `bottom` legend may scroll.
- A reference line on `x` draws its marker above the plot whatever its `textPosition`.
- Annotations group in fixed-width buckets from the first category, so on a calendar interval an event near a bucket's edge can group with its neighbor.
- A stacked area `gradient` without `splitBy` is denser near the baseline than Kibana's.
- Elastic Charts paints in fixed bands (annotations beneath, then bars, areas and lines, then annotations above), so overlapping layers can paint out of the Scene's order.

### `metric`

- `layout.icon` is not drawn, and `trend.xDomain` and `trend.yDomain` are not applied.
- Title and subtitle colors are Elastic Charts' contrast choice against the tile.

### `partition`

- Slice label colors are Elastic Charts' contrast choice.
- Where legend items with one sum carry different `valueText`s, none of them shows a legend value.
- `interactions.emphasis` is not drawn.

### `heatmap`

- Cell label colors are Elastic Charts' contrast choice.
- Where cells share a value but carry different `valueText`s, none of them is labelled.
- A time axis draws a column per `interval`, so columns with no row draw empty.
- `interactions.emphasis` and `sync` are not drawn.

### `gauge`

- Value bar, tick and text colors are Kibana's bullet theme's, not the Scene's chrome.
- A circle draws no `max` tick label, which lies on its first.

### `tagCloud`

- Word placement differs between the browser and other engines, and a word that fits in one may not in another.
- Words that do not fit are left out with no warning.
- `interactions.emphasis` is not drawn.

### All kinds

- Each host render hands the engine a new, equal Scene, so an unchanged chart recomputes and repaints whenever its host renders.
