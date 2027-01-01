# Migrating from 0.7 to 0.8

0.8.0 renames the public names that disagreed with their neighbors. A 0.7 `Composition` stays valid, and no output changes. Every acronym in a name is now cased as a word, as `Json`, `Jsx`, and `Url` already were, so `HTML` becomes `Html`. The browser-side helpers move to a new `./dom` entry, which loads neither React nor `react-dom`.

## Renamed

| 0.7 | 0.8 |
| --- | --- |
| `renderHTMLWithDispatcher(composition, { dispatcher, options, …rest })` (`./html`) | `renderHtmlEnvelope(composition, dispatcher, { …options, …rest })`; `HtmlEnvelopeOptions` is `HtmlRenderOptions` plus `validate`, `styleAdapter`, `enhancementDefinitions`, and `defaultAriaLabel` |
| `HTMLRenderOptions` (SDK `./html`, runtime `.` and `./html`) | `HtmlRenderOptions` |
| `HTMLRenderResult` (SDK `./html`, runtime `.` and `./html`) | `HtmlRenderResult` |
| `HTMLStyleAdapter` (SDK `./html`, runtime `.` and `./core`) | `HtmlStyleAdapter` |
| `HTMLRenderDispatcher` (`./html`) | `HtmlRenderDispatcher` |
| `collectHTMLStyles` (`./html`) | `collectHtmlStyles` |
| `PrimitiveConformanceHarness.renderHTML` (`./testing`) | `renderHtml` |
| `PackTypes.collector`, `DefaultPackTypes.collector` | `styleCollector`, as `PrimitivePackInput` already tags it |
| `RuntimeAuthoringContext.schemaFor(types)` (runtime) | `schemaForTypes(types)`, beside `describePrimitives(types)`; a container's `PrimitiveDefinition.schemaFor` keeps its name |
| `onValidationError: 'collect'` on the runtime's `text`, `markdown`, `slack`, and `snapshot` surfaces | `onValidationError: 'ignore'`. Those results have nowhere to carry findings, so `'collect'` always discarded them; `'collect'` stays on `html`, which returns them on `validationErrors` |

`HtmlSurface`, `htmlSurface`, and `mountHtml` keep their names, which already followed the rule.

A pack that binds its own `PackTypes` renames the field:

```ts
// 0.7
interface MyPackTypes extends DefaultPackTypes {
  collector: MyStyleCollector;
}

// 0.8
interface MyPackTypes extends DefaultPackTypes {
  styleCollector: MyStyleCollector;
}
```

## Moved between entries

| 0.7 import | 0.8 import |
| --- | --- |
| `mountHtml` from `@elastic/isomer-sdk/react` | `@elastic/isomer-sdk/dom` |
| `runEnhancementScript` from `@elastic/isomer-sdk/react` | `@elastic/isomer-sdk/dom` |
| `findNodeElementPairs` from `@elastic/isomer-sdk/react` | `@elastic/isomer-sdk/dom` |
| `measureDom` from `@elastic/isomer-sdk/react` | `@elastic/isomer-sdk/dom` |
| `createDistillateStyleAdapter` from `@elastic/isomer-sdk/html` | `@elastic/isomer-sdk/react`, where a runtime that never loads `react-dom/server` already imported it |
| `DistilleryCollectors` from `@elastic/isomer-sdk/html` | `@elastic/isomer-sdk/react` |

Each name is now exported from one entry. See [Entry points](api.md#entry-points).
