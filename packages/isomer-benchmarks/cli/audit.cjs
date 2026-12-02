/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const Module = require('node:module');
const fs = require('node:fs');
const { resolve: absolute } = require('node:path');
const { fileURLToPath } = require('node:url');
const {
  active,
  recordPath,
  recordUnresolved,
  rejectWorker,
} = require('./audit_shared.cjs');

if (active) {
  require('node:child_process').fork = rejectWorker;
  const threads = require('node:worker_threads');
  threads.Worker = new Proxy(threads.Worker, {
    construct(Target, args) {
      const [, options] = args;
      if (
        (options?.env !== undefined && options.env !== threads.SHARE_ENV) ||
        options?.execArgv !== undefined
      ) {
        return rejectWorker();
      }
      return Reflect.construct(Target, args);
    },
  });
  const asset = (file) => {
    if (file instanceof URL) {
      file = fileURLToPath(file);
    }
    if (Buffer.isBuffer(file)) {
      file = file.toString();
    }
    if (typeof file === 'string') {
      recordPath(absolute(file));
    }
  };
  const readSync = fs.readFileSync;
  fs.readFileSync = function (file, ...args) {
    const value = readSync.call(this, file, ...args);
    asset(file);
    return value;
  };
  const read = fs.readFile;
  fs.readFile = function (file, ...args) {
    const callback = args.pop();
    return read.call(this, file, ...args, function (error, ...values) {
      if (!error) {
        asset(file);
      }
      return callback.call(this, error, ...values);
    });
  };
  const readPromise = fs.promises.readFile;
  fs.promises.readFile = async function (file, ...args) {
    const value = await readPromise.call(this, file, ...args);
    asset(file);
    return value;
  };
  const stream = fs.createReadStream;
  fs.createReadStream = function (file, ...args) {
    const value = stream.call(this, file, ...args);
    const emit = value.emit;
    value.emit = function (event, ...values) {
      if (event === 'data') {
        asset(file);
      }
      return emit.call(this, event, ...values);
    };
    return value;
  };
  Module.syncBuiltinESMExports();
  const seen = new Set(Object.keys(require.cache));
  const recordCache = () => {
    for (const file of Object.keys(require.cache)) {
      if (!seen.has(file)) {
        seen.add(file);
        recordPath(file);
      }
    }
  };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    try {
      return load.call(this, request, ...rest);
    } catch (error) {
      const [parent] = rest;
      const aliases = JSON.parse(process.env.ISOMER_BENCH_ALIAS ?? '{}');
      const destination = Object.hasOwn(aliases, request)
        ? aliases[request]
        : request;
      try {
        const file = Module._resolveFilename(request, ...rest);
        if (typeof file === 'string' && !Module.isBuiltin(file)) {
          recordPath(file);
        }
      } catch {
        let paths;
        try {
          paths = Module._resolveLookupPaths(destination, parent);
        } catch {
          paths = [];
        }
        recordUnresolved(destination, parent?.filename, error, paths);
      }
      throw error;
    } finally {
      recordCache();
    }
  };
}
