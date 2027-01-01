# Migrating to 0.8

## Authoring schemas return a new instance

`fromChildren`, `fromNodeChildren`, and `fromTextChildren` now return a new
schema rather than their argument. Code that compares schema identities or
registers the argument for the authored field must use the returned schema.
An argument with a global registry `id` is refused; call the helper first and
set the `id` on its result.
