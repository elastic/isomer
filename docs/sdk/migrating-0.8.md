# Migrating from 0.7 to 0.8

## Authoring

- `toComposition` calls plain function components instead of refusing them, so code in an element tree now runs. Pass only elements your own code built ([Function components](authoring.md#function-components)).
- An HTML tag or a component wrapped in `memo` among text children throws `EXPECTED_AUTHOR_COMPONENT` instead of `EXPECTED_TEXT_CHILDREN`, in `toComposition` and `textFromChildren`. A plain-object child throws `EXPECTED_JSX_ELEMENT` instead of React's own error.
