/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A `compare` child that runs a suite's `prepare` against the build in place,
// and writes the prepared scenarios to fd 3.
//
//   node cli/prepare.cjs <suite> <picked scenarios file>

const { readFileSync, writeSync } = require('node:fs');

const main = async () => {
  const [suiteName, picked] = process.argv.slice(2);
  const prepared = await require(`./suites/${suiteName}.cjs`).prepare(
    JSON.parse(readFileSync(picked, 'utf8'))
  );
  writeSync(3, JSON.stringify(prepared));
};

main().catch((error) => {
  if (process.env.ISOMER_BENCH_AUDIT === '1') {
    require('./audit_shared.cjs').recordFailure(error);
  }
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});
