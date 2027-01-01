/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The root `type` a measured runtime accepts: `composition` from 0.8, `view`
// before it. A suite that runs against another checkout builds its
// compositions with this, so a run against an older install still measures
// valid input.

const rootTypeOf = (runtime) =>
  runtime
    .validate({ type: 'composition', body: [] })
    .errors.some(({ path }) => path === 'type')
    ? 'view'
    : 'composition';

module.exports = { rootTypeOf };
