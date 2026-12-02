/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const Module = require('node:module');
const { active, recordPath, recordUnresolved } = require('./audit_shared.cjs');

if (active) {
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    try {
      const file = resolve.call(this, request, ...rest);
      if (typeof file === 'string' && !Module.isBuiltin(file)) {
        recordPath(file);
      }
      return file;
    } catch (error) {
      const [parent, , options] = rest;
      let paths;
      try {
        paths = Array.isArray(options?.paths)
          ? options.paths.flatMap(
              (base) =>
                Module._resolveLookupPaths(request, {
                  ...parent,
                  paths: Module._nodeModulePaths(base),
                }) ?? []
            )
          : Module._resolveLookupPaths(request, parent);
      } catch {
        paths = [];
      }
      recordUnresolved(request, parent?.filename, error, paths);
      throw error;
    }
  };
}
