/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const Module = require('node:module');
const {
  active,
  recordPath,
  recordUnresolved,
  rejectWorker,
} = require('./audit_shared.cjs');

if (active) {
  require('node:child_process').fork = rejectWorker;
  require('node:worker_threads').Worker = new Proxy(
    require('node:worker_threads').Worker,
    { construct: rejectWorker }
  );
  Module.syncBuiltinESMExports();
  const load = Module._load;
  Module._load = function (request, ...rest) {
    try {
      const file = Module._resolveFilename(request, ...rest);
      if (typeof file === 'string' && !Module.isBuiltin(file)) {
        recordPath(file);
      }
      return load.call(this, request, ...rest);
    } catch (error) {
      const [parent] = rest;
      let paths;
      try {
        paths = Module._resolveLookupPaths(request, parent);
      } catch {
        paths = [];
      }
      recordUnresolved(request, parent?.filename, error, paths);
      throw error;
    }
  };
}
