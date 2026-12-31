# Migrating from 0.7 to 0.8

0.8.0 splits `@elastic/isomer-sdk`'s root entry by who imports it. The root keeps what a pack author defines primitives and packs with; what builds a runtime from packs moves to `./assembly`, and the Studio config types move to `./studio`. Nothing is renamed, no behavior changes, and a 0.7 `Composition` stays valid. Only imports change: a name below no longer resolves from `@elastic/isomer-sdk` and is imported from its new entry instead.

```ts
// 0.7
import { createCompositionValidator, definePrimitive } from '@elastic/isomer-sdk';
import type { StudioConfig } from '@elastic/isomer-sdk';

// 0.8
import { definePrimitive } from '@elastic/isomer-sdk';
import { createCompositionValidator } from '@elastic/isomer-sdk/assembly';
import type { StudioConfig } from '@elastic/isomer-sdk/studio';
```

A host that builds its runtime with `@elastic/isomer-runtime` rarely imported these names itself. `IsomerError`, `CompositionValidationError`, `ISOMER_ERROR_CODES`, `IsomerErrorCode` and `ValidationError` stay on the root and are on `./assembly` too, so code that catches them changes nothing. `./assembly` loads what the root loads; `./studio` holds types alone. See [Entry points](api.md#entry-points).

## Moved to `./assembly`

| 0.7 import from `@elastic/isomer-sdk` | 0.8 import from |
| --- | --- |
| `AnySurfaceDefinition` | `@elastic/isomer-sdk/assembly` |
| `AuthoringJsonSchemaOptions` | `@elastic/isomer-sdk/assembly` |
| `authoringSchemaSubset` | `@elastic/isomer-sdk/assembly` |
| `bindFrame` | `@elastic/isomer-sdk/assembly` |
| `BoundFrame` | `@elastic/isomer-sdk/assembly` |
| `buildAuthoringJsonSchema` | `@elastic/isomer-sdk/assembly` |
| `buildCompositionJsonSchema` | `@elastic/isomer-sdk/assembly` |
| `CheckedComposition` | `@elastic/isomer-sdk/assembly` |
| `CheckedValidationResult` | `@elastic/isomer-sdk/assembly` |
| `checkInputBudget` | `@elastic/isomer-sdk/assembly` |
| `checkLayout` | `@elastic/isomer-sdk/assembly` |
| `ChildNodeRef` | `@elastic/isomer-sdk/assembly` |
| `ChildNodeWalker` | `@elastic/isomer-sdk/assembly` |
| `composePacks` | `@elastic/isomer-sdk/assembly` |
| `CompositionJsonSchemaOptions` | `@elastic/isomer-sdk/assembly` |
| `compositionToRender` | `@elastic/isomer-sdk/assembly` |
| `createChildNodeWalker` | `@elastic/isomer-sdk/assembly` |
| `createCompositionParser` | `@elastic/isomer-sdk/assembly` |
| `createCompositionValidator` | `@elastic/isomer-sdk/assembly` |
| `createPrimitiveDispatcher` | `@elastic/isomer-sdk/assembly` |
| `describeCapabilities` | `@elastic/isomer-sdk/assembly` |
| `formatValidationError` | `@elastic/isomer-sdk/assembly` |
| `formatValidationErrors` | `@elastic/isomer-sdk/assembly` |
| `formatZodIssues` | `@elastic/isomer-sdk/assembly` |
| `getCompositionSchemaForDefinitions` | `@elastic/isomer-sdk/assembly` |
| `HostCapabilities` | `@elastic/isomer-sdk/assembly` |
| `InputBudget` | `@elastic/isomer-sdk/assembly` |
| `InputBudgetCheck` | `@elastic/isomer-sdk/assembly` |
| `isInputRefusal` | `@elastic/isomer-sdk/assembly` |
| `LayoutBox` | `@elastic/isomer-sdk/assembly` |
| `LayoutFinding` | `@elastic/isomer-sdk/assembly` |
| `mapCompositionNodes` | `@elastic/isomer-sdk/assembly` |
| `MAX_INPUT_CHARACTERS` | `@elastic/isomer-sdk/assembly` |
| `MAX_INPUT_DEPTH` | `@elastic/isomer-sdk/assembly` |
| `MAX_INPUT_VALUES` | `@elastic/isomer-sdk/assembly` |
| `MAX_PACK_VERSIONS` | `@elastic/isomer-sdk/assembly` |
| `MAX_REPORTED_ERRORS` | `@elastic/isomer-sdk/assembly` |
| `ParsedComposition` | `@elastic/isomer-sdk/assembly` |
| `PrimitiveDispatcher` | `@elastic/isomer-sdk/assembly` |
| `scopeScript` | `@elastic/isomer-sdk/assembly` |
| `someBodyNode` | `@elastic/isomer-sdk/assembly` |
| `SURFACE_NAME_PATTERN` | `@elastic/isomer-sdk/assembly` |
| `SURFACE_NAMES` | `@elastic/isomer-sdk/assembly` |
| `SurfaceDefinition` | `@elastic/isomer-sdk/assembly` |
| `SurfaceSupport` | `@elastic/isomer-sdk/assembly` |
| `ValidationErrorMode` | `@elastic/isomer-sdk/assembly` |
| `ValidationResult` | `@elastic/isomer-sdk/assembly` |
| `ValidationWarning` | `@elastic/isomer-sdk/assembly` |
| `warningsForSurface` | `@elastic/isomer-sdk/assembly` |

## Moved to `./studio`

| 0.7 import from `@elastic/isomer-sdk` | 0.8 import from |
| --- | --- |
| `PreviewZoom` | `@elastic/isomer-sdk/studio` |
| `RenderPdf` | `@elastic/isomer-sdk/studio` |
| `StudioApp` | `@elastic/isomer-sdk/studio` |
| `StudioAppPage` | `@elastic/isomer-sdk/studio` |
| `StudioAppProps` | `@elastic/isomer-sdk/studio` |
| `StudioAppSurface` | `@elastic/isomer-sdk/studio` |
| `StudioCompose` | `@elastic/isomer-sdk/studio` |
| `StudioConfig` | `@elastic/isomer-sdk/studio` |
| `StudioConfigRuntime` | `@elastic/isomer-sdk/studio` |
| `StudioPreset` | `@elastic/isomer-sdk/studio` |
| `StudioPresetFrame` | `@elastic/isomer-sdk/studio` |
| `StudioPreviewProps` | `@elastic/isomer-sdk/studio` |
| `StudioRuntimeInputs` | `@elastic/isomer-sdk/studio` |
| `StudioStylesheetFile` | `@elastic/isomer-sdk/studio` |
| `StudioSurfaceProps` | `@elastic/isomer-sdk/studio` |
| `StudioTheme` | `@elastic/isomer-sdk/studio` |
