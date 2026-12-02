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
  recordReference,
  rejectWorker,
} = require('./audit_shared.cjs');

if (active) {
  require('node:child_process').fork = rejectWorker;
  const threads = require('node:worker_threads');
  threads.Worker = new Proxy(threads.Worker, {
    construct(Target, args, newTarget) {
      const [, options] = args;
      if (
        (options?.env !== undefined && options.env !== threads.SHARE_ENV) ||
        options?.execArgv !== undefined
      ) {
        return rejectWorker();
      }
      return Reflect.construct(Target, args, newTarget);
    },
  });
  const references = new Map();
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...args) {
    const file = resolve.call(this, request, parent, ...args);
    const target = process.env.ISOMER_BENCH_TARGET;
    if (
      typeof file === 'string' &&
      (request === target || request.startsWith(`${target}/`))
    ) {
      const byIssuer = references.get(file) ?? new Map();
      const key = `${parent?.filename}\0${request}`;
      if (!byIssuer.has(key)) {
        byIssuer.set(key, {
          request,
          issuer: parent?.filename,
          paths: Module._resolveLookupPaths(request, parent),
        });
      }
      references.set(file, byIssuer);
    }
    return file;
  };
  const consumed = (file) => {
    recordPath(file);
    for (const { request, issuer, paths } of references.get(file)?.values() ??
      []) {
      recordReference(request, issuer, paths);
    }
  };
  const descriptors = new Map();
  const inputPaths = (file) => {
    if (file instanceof URL) {
      file = fileURLToPath(file);
    }
    if (Buffer.isBuffer(file)) {
      file = file.toString();
    }
    if (typeof file !== 'string') {
      return undefined;
    }
    file = absolute(file);
    try {
      return [...new Set([file, fs.realpathSync(file)])];
    } catch {
      return [file];
    }
  };
  const openSync = fs.openSync;
  fs.openSync = function (file, ...args) {
    const fd = openSync.call(this, file, ...args);
    descriptors.set(fd, inputPaths(file));
    return fd;
  };
  const closeSync = fs.closeSync;
  fs.closeSync = function (fd) {
    const value = closeSync.call(this, fd);
    descriptors.delete(fd);
    return value;
  };
  const open = fs.open;
  fs.open = function (file, ...args) {
    if (typeof args.at(-1) !== 'function') {
      return open.call(this, file, ...args);
    }
    const callback = args.pop();
    return open.call(this, file, ...args, function (error, fd) {
      if (!error) {
        descriptors.set(fd, inputPaths(file));
      }
      return callback.call(this, error, fd);
    });
  };
  const close = fs.close;
  fs.close = function (fd, ...args) {
    if (typeof args.at(-1) !== 'function') {
      const value = close.call(this, fd, ...args);
      descriptors.delete(fd);
      return value;
    }
    const callback = args.pop();
    return close.call(this, fd, ...args, function (error) {
      if (!error) {
        descriptors.delete(fd);
      }
      return callback.call(this, error);
    });
  };
  const openPromise = fs.promises.open;
  fs.promises.open = async function (file, ...args) {
    const handle = await openPromise.call(this, file, ...args);
    const path = inputPaths(file);
    descriptors.set(handle.fd, path);
    for (const method of ['readFile', 'read', 'readv']) {
      const original = handle[method];
      handle[method] = async function (...values) {
        const result = await original.apply(this, values);
        if (path !== undefined) {
          path.forEach(consumed);
        }
        return result;
      };
    }
    const close = handle.close;
    handle.close = function (...values) {
      descriptors.delete(handle.fd);
      return close.apply(this, values);
    };
    return handle;
  };
  const asset = (file) => {
    const path =
      typeof file === 'number'
        ? descriptors.get(file)
        : typeof file?.fd === 'number'
          ? descriptors.get(file.fd)
          : inputPaths(file);
    if (path !== undefined) {
      path.forEach(consumed);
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
    if (typeof args.at(-1) !== 'function') {
      return read.call(this, file, ...args);
    }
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
        const [options] = args;
        const fd = options?.fd;
        asset(fd == null ? file : typeof fd === 'number' ? fd : fd.fd);
      }
      return emit.call(this, event, ...values);
    };
    return value;
  };
  Module.syncBuiltinESMExports();
  for (const file of Object.keys(Module._cache)) {
    consumed(file);
  }
  Module._cache = new Proxy(Module._cache, {
    set(cache, file, value) {
      const changed = Reflect.set(cache, file, value);
      if (changed && typeof file === 'string') {
        consumed(file);
      }
      return changed;
    },
  });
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
    }
  };
}
