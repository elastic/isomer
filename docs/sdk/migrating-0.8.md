# Migrating from 0.7 to 0.8

## Authoring

- `toComposition` calls plain function components instead of refusing them, so code in an element tree now runs. Pass only elements your own code built ([Function components](authoring.md#function-components)).
- `toComposition` and `textFromChildren` throw `EXPECTED_AUTHOR_COMPONENT` for an HTML tag or a component wrapped in `memo`, wherever it appears. Before, it threw `EXPECTED_TEXT_CHILDREN` among a primitive's text children and `EXPECTED_JSX_ELEMENT` elsewhere. A plain-object child throws `EXPECTED_JSX_ELEMENT` instead of React's own error.
