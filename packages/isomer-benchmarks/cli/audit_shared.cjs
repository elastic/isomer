/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { existsSync, readFileSync, writeSync } = require('node:fs');
const { createRequire } = require('node:module');
const { dirname, isAbsolute, join, resolve } = require('node:path');
const { fileURLToPath } = require('node:url');

const { failureMessages, consoleMessages } = require('./failure.cjs');

if (
  process.env.ISOMER_BENCH_AUDIT === '1' &&
  !process.env.ISOMER_BENCH_AUDIT_PID
) {
  process.env.ISOMER_BENCH_AUDIT_PID = String(process.pid);
}
const active =
  process.env.ISOMER_BENCH_AUDIT === '1' &&
  process.env.ISOMER_BENCH_AUDIT_PID === String(process.pid);
let suppressed = 0;
const record = (value) => {
  if (active && suppressed === 0) {
    writeSync(4, `${JSON.stringify(value)}\n`);
  }
};
const recordPath = (file) => record(file);
const recordHint = (file, error) =>
  record({ hint: file, error: String(error?.message ?? error) });
const rejectWorker = () => {
  const message =
    'compare: workload workers and forked Node processes cannot be audited';
  record({ unsupported: message });
  throw new Error(message);
};
const withoutTrace = (run) => {
  suppressed++;
  try {
    return run();
  } finally {
    suppressed--;
  }
};
const recordUnresolved = (
  specifier,
  issuer,
  error,
  paths,
  resolved = false
) => {
  if (!active || suppressed > 0) {
    return;
  }
  const report = (file) => recordHint(file, error);
  try {
    if (
      !resolved &&
      ![
        'MODULE_NOT_FOUND',
        'ERR_MODULE_NOT_FOUND',
        'ERR_PACKAGE_PATH_NOT_EXPORTED',
        'ERR_UNSUPPORTED_DIR_IMPORT',
      ].includes(error?.code)
    ) {
      return;
    }
    const target = process.env.ISOMER_BENCH_TARGET;
    const parent = issuer?.startsWith('file:')
      ? fileURLToPath(issuer)
      : (issuer ?? join(process.cwd(), 'noop.cjs'));
    const match = (dir, stopUnnamed = false) => {
      const file = join(dir, 'package.json');
      if (!existsSync(file)) {
        return false;
      }
      const { name } = JSON.parse(readFileSync(file, 'utf8'));
      if (name === target) {
        report(file);
      }
      return stopUnnamed || typeof name === 'string';
    };
    if (
      specifier.startsWith('.') ||
      isAbsolute(specifier) ||
      specifier.startsWith('file:')
    ) {
      const file = specifier.startsWith('file:')
        ? fileURLToPath(specifier)
        : resolve(dirname(parent), specifier);
      for (let dir = dirname(file); ; dir = dirname(dir)) {
        if (match(dir) || dirname(dir) === dir) {
          return;
        }
      }
    }
    if (specifier.startsWith('#')) {
      return;
    }
    const name = specifier
      .split('/')
      .slice(0, specifier.startsWith('@') ? 2 : 1)
      .join('/');
    for (let dir = dirname(parent); ; dir = dirname(dir)) {
      const file = join(dir, 'package.json');
      if (existsSync(file)) {
        const own = JSON.parse(readFileSync(file, 'utf8'));
        if (own.name === name && own.name === target) {
          report(file);
        }
        break;
      }
      if (dirname(dir) === dir) {
        break;
      }
    }
    for (const dir of paths ??
      createRequire(parent).resolve.paths(specifier) ??
      []) {
      if (match(join(dir, name), true)) {
        return;
      }
    }
  } catch {
    // Preserve the workload's original resolution error.
  }
};
module.exports = {
  active,
  recordPath,
  recordUnresolved,
  withoutTrace,
  rejectWorker,
  recordLoadFailure: (file, error) =>
    recordUnresolved(file, undefined, error, undefined, true),
  recordReport: (values, level, output) =>
    record({
      reported: true,
      level,
      output,
      messages: consoleMessages(values),
    }),
  recordFailure: (error) => record({ failure: failureMessages(error) }),
  recordScope: (scope) => record({ scope }),
};
