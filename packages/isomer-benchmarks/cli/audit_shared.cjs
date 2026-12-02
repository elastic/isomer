/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const {
  existsSync,
  readFileSync,
  realpathSync,
  writeSync,
} = require('node:fs');
const { createRequire } = require('node:module');
const { basename, dirname, isAbsolute, join, resolve } = require('node:path');
const { fileURLToPath } = require('node:url');

const {
  failureMessages,
  consoleMessages,
  errorLocations,
} = require('./failure.cjs');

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
const sourceLoads = new AsyncLocalStorage();
const record = (value) => {
  if (active && suppressed === 0) {
    writeSync(4, `${JSON.stringify(value)}\n`);
  }
};
const recordPath = (file) => {
  if (file !== sourceLoads.getStore()?.source) {
    record(file);
  }
};
const requests = new Set();
const recordRequest = (request, issuer, file) => {
  if (!active || suppressed > 0) {
    return;
  }
  issuer = typeof issuer === 'string' ? issuer : undefined;
  const key = JSON.stringify([request, issuer, file]);
  if (!requests.has(key)) {
    requests.add(key);
    record({ loadedRequest: request, issuer, file });
  }
};
const recordHint = (file, error, attempt) =>
  record({ hint: file, error: String(error?.message ?? error), attempt });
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
  resolved = false,
  attempt = false
) => {
  if (!active || suppressed > 0) {
    return;
  }
  const report = (file) => recordHint(file, error, attempt);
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
        if (
          match(dir) ||
          dirname(dir) === dir ||
          basename(dir) === 'node_modules'
        ) {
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
      if (dirname(dir) === dir || basename(dir) === 'node_modules') {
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
const recordLoadFailure = (file, error) => {
  try {
    const expected = fileURLToPath(file);
    const same = (value) => {
      try {
        return (
          (value.startsWith('file:') ? fileURLToPath(value) : value) ===
          expected
        );
      } catch {
        return false;
      }
    };
    const messages = consoleMessages([error]);
    let message;
    if (errorLocations(error).some(same)) {
      message = messages[0];
    }
    if (message === undefined) {
      message = messages.find((value) => {
        if (value.startsWith('Module "')) {
          const end = value.indexOf('"', 8);
          return end >= 0 && same(value.slice(8, end));
        }
        if (value.startsWith('Unknown file extension "')) {
          const start = value.indexOf('" for ');
          return start >= 0 && same(value.slice(start + 6));
        }
        return false;
      });
    }
    if (message !== undefined) {
      recordUnresolved(file, undefined, { message }, undefined, true);
    }
  } catch {
    return;
  }
};

module.exports = {
  active,
  recordPath,
  recordPaths: (paths) => {
    const context = sourceLoads.getStore();
    if (context && paths.at(-1) === context.source) {
      context.reads.push(...paths);
    } else {
      paths.forEach(recordPath);
    }
  },
  recordRequest,
  recordUnresolved,
  withoutTrace,
  withSourceLoad: async (file, run) => {
    const source = file.startsWith('file:')
      ? withoutTrace(() => {
          const path = fileURLToPath(file);
          try {
            return realpathSync(path);
          } catch {
            return path;
          }
        })
      : undefined;
    const context = { source, reads: [] };
    return sourceLoads.run(context, async () => {
      const result = await run();
      context.reads.forEach(record);
      return result;
    });
  },
  rejectWorker,
  recordLoadFailure,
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
