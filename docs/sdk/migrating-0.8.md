# Migrating from 0.7 to 0.8

## Authoring

- `toComposition` calls plain function components instead of refusing them, so code in an element tree now runs. Pass only elements your own code built ([Function components](authoring.md#function-components)).
- An HTML tag or a component wrapped in `memo` among a primitive's children throws `EXPECTED_AUTHOR_COMPONENT`, in `toComposition` and `textFromChildren`. Before, it threw `EXPECTED_TEXT_CHILDREN` when the primitive takes text and `EXPECTED_JSX_ELEMENT` when it does not. A plain-object child throws `EXPECTED_JSX_ELEMENT` instead of React's own error.
