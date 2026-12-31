# Pack contract

## `definePrimitive` — the local binding

`src/render/context.ts` declares the pack's `PackTypes` once, and `src/primitives/define.ts` binds the SDK's `definePrimitive` to it so each primitive names only its `type` and schema:

```ts
// src/render/context.ts
export interface SlidePackTypes extends DefaultPackTypes {
  theme: SlideFrameTheme;
  context: SlideRenderContext;
}

// src/primitives/define.ts
const defineSlidePrimitive = definePrimitiveFor<SlidePackTypes>();

export const definePrimitive = <
  const TType extends string,
  TSchema extends PrimitiveSchema,
>(
  definition: PrimitiveInput<TType, TSchema, SlidePackTypes>
): DefinedPrimitive<TType, TSchema, SlidePackTypes> => {
  const primitive = defineSlidePrimitive<TType, TSchema>(definition);
  recordDefinition(primitive);
  return primitive;
};
```

A schema cannot import the registry, which imports every schema, so `recordDefinition` keeps each definition for `packWalk`, the child walk the schemas' checks use.

- `theme` — the palette lower bound this pack places on a frame.
- `context` — the Distillate class-name context the React renderers receive, a `StyledRenderContext<StyleHandle>` over Distillate's own `StyleHandle`, so `resolveClassName` takes Distillate handles. `SlideReactEnv` is `SurfaceMap<SlidePackTypes>['react']['env']`, the one `env` type every `react` renderer in the pack is written against.

Everything else stays at the SDK default. A new pack declares its own `PackTypes` the same way.

## `definePrimitivePack<SlideFrameTheme>`

`src/pack.ts` calls `definePrimitivePack<SlideFrameTheme>` with `distillery: slideDistillery`. The theme is the **declared** lower bound — what any runtime holding this pack must supply to its frames. The distillery is this pack's CSS, which a runtime styles beside every other pack's distillery through one adapter, and which the `snapshot` surface emits alongside the tree. The bound is stated once, as the type argument.

## Surface declaration

The pack declares no `surfaces`. `snapshot` is not declarable — every pack reaches it through its `react` renderers.

Every primitive has a native `slack` renderer, and `src/registry.test.ts` fails when one does not. The containers (`slideFrame`, `slideSplitLayout`, `slideStackLayout`, `slideWindowLayout`, `titleSlide` for its aside, and `slideAnnotatedRender` for its render) render each child through `scope.renderSlack`, so the dispatcher decides per child: a foreign node without a `slack` renderer falls back through its Markdown alone. A container without a `slack` renderer sends its whole subtree through the Markdown fallback without a collector or when `hasOwnContent` is true, and a native renderer below it never runs; [when a container needs a Slack renderer](../../sdk/slack.md#when-a-container-needs-a-slack-renderer) describes the picture-collection exception.

## The registry

`src/registry.ts` is hand-maintained. It exports `slideDeckPrimitives` (the array) and `slidePrimitiveTypes` (the type strings). Keep it alphabetically sorted.
