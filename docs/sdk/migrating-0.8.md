# Migrating from 0.7 to 0.8

0.8.0 derives the theme a pack requires from its primitives. It changes types only: a 0.7 `Composition` stays valid, and no surface's output changes.

## A pack's theme is derived from its primitives

`definePrimitivePack` now infers `PrimitivePack<TTheme>` from the `theme` of the `PackTypes` each primitive was defined with, rather than taking it on trust ([The theme a pack requires](packs.md#the-theme-a-pack-requires)). Code that compiled in 0.7 may stop compiling:

- **An explicit type argument narrower than the primitives read is an error.** `definePrimitivePack<Paper>({ primitives: [inkNote] })` used to compile and read `theme.ink` from a frame that supplied `Paper`. Name the palette the primitives read, or drop the argument and let the pack derive it.
- **A pack that omitted the argument now requires what its primitives read.** It was `PrimitivePack<unknown>` and fit any frame; a runtime now checks its frames against the derived palette.
- **Primitives erased to `AnyPrimitiveDefinition[]` require `never`.** A pack built from such an array can no longer be given a frame, and an explicit type argument no longer covers it. Keep the definitions' own types, or type the array `AnyPrimitiveDefinition<T>[]` for the palette `T` they read.
- **`AnyPrimitiveDefinition` and `PrimitiveDefinition` carry a phantom `__theme`, and `AnyPrimitiveDefinition` and `PrimitivePackInput` take an optional `TTheme`.** Both default to `never`, so a slot typed without the argument still holds every definition. A definition built by hand, without `definePrimitive` or an annotation, has no `__theme` and contributes `unknown`.

## Added

`PrimitivesTheme<TPrimitives>`, the palette a set of primitives requires, as `definePrimitivePack` derives it.
