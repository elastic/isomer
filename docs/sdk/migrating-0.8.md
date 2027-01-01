# Migrating from 0.7 to 0.8

## Authoring

- `toComposition` calls plain function components instead of refusing them, so code in an element tree now runs. Pass only elements your own code built ([Function components](authoring.md#function-components)).
- `textFromChildren` throws `EXPECTED_AUTHOR_COMPONENT` instead of `EXPECTED_TEXT_CHILDREN` for an HTML tag or a component wrapped in `memo`.
