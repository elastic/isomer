/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const Module = require('node:module');
const fs = require('node:fs');
const { dirname, isAbsolute, join, parse, sep } = require('node:path');
const { fileURLToPath } = require('node:url');
const {
  active,
  recordPath,
  recordPaths,
  recordRequest,
  recordUnresolved,
  recordFailure,
  recordReport,
  rejectWorker,
} = require('./audit_shared.cjs');

if (active) {
  process.on('uncaughtExceptionMonitor', recordFailure);
  const captures = [];
  const stderrWrite = process.stderr.write;
  process.stderr.write = function (chunk, ...args) {
    const value = stderrWrite.call(this, chunk, ...args);
    if (captures.length > 0) {
      const encoding =
        typeof args[0] === 'string'
          ? args[0]
          : this._writableState.defaultEncoding;
      const bytes =
        typeof chunk === 'string'
          ? Buffer.from(chunk, encoding)
          : Buffer.from(chunk);
      captures.at(-1).push(bytes);
    }
    return value;
  };
  for (const method of ['error', 'warn']) {
    const report = console[method];
    console[method] = function (...args) {
      const chunks = [];
      captures.push(chunks);
      let value;
      try {
        value = report.apply(this, args);
      } finally {
        captures.pop();
      }
      recordReport(args, method, Buffer.concat(chunks).toString('base64'));
      return value;
    };
  }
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
  const frames = [];
  const findPath = Module._findPath;
  const metadataRead = fs.readFileSync;
  Module._findPath = function (request, paths, ...args) {
    const file = findPath.call(this, request, paths, ...args);
    const frame = frames.at(-1);
    if (
      !file ||
      frame?.request !== request ||
      request.startsWith('.') ||
      request.startsWith('/') ||
      request.startsWith('node:')
    ) {
      return file;
    }
    const name = request
      .split('/')
      .slice(0, request.startsWith('@') ? 2 : 1)
      .join('/');
    for (const base of paths ?? []) {
      let winner = false;
      try {
        if (findPath.call(this, request, [base], ...args) !== file) {
          continue;
        }
        winner = true;
        const manifest = join(base, name, 'package.json');
        if (
          JSON.parse(metadataRead(manifest, 'utf8')).name ===
          process.env.ISOMER_BENCH_TARGET
        ) {
          frame.owners.push({ file, manifest });
        }
        break;
      } catch {
        if (winner) {
          break;
        }
        continue;
      }
    }
    return file;
  };
  const resolveFilename = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...args) {
    let file;
    try {
      file = resolveFilename.call(this, request, parent, ...args);
    } catch (error) {
      let paths;
      try {
        const options = args[1];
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
      const frame = frames.at(-1);
      recordUnresolved(
        request,
        parent?.filename,
        error,
        paths,
        false,
        frame?.request === request && frame.parent === parent
          ? {
              request,
              issuer:
                typeof parent?.filename === 'string'
                  ? parent.filename
                  : undefined,
            }
          : false
      );
      throw error;
    }
    const frame = frames.at(-1);
    if (
      frame?.request === request &&
      frame.parent === parent &&
      !frame.resolved &&
      (request === process.env.ISOMER_BENCH_TARGET ||
        request.startsWith(`${process.env.ISOMER_BENCH_TARGET}/`))
    ) {
      frame.resolved = true;
      for (
        let dir = dirname(parent?.filename ?? process.cwd());
        ;
        dir = dirname(dir)
      ) {
        const manifest = join(dir, 'package.json');
        if (fs.existsSync(manifest)) {
          try {
            const own = JSON.parse(metadataRead(manifest, 'utf8'));
            if (
              own.exports != null &&
              own.name === process.env.ISOMER_BENCH_TARGET &&
              (request === own.name || request.startsWith(`${own.name}/`))
            ) {
              frame.owners.push({ file, manifest });
            }
          } catch {
            break;
          }
          break;
        }
        if (dirname(dir) === dir || dir.endsWith(`${sep}node_modules`)) {
          break;
        }
      }
    }
    return file;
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
    try {
      const raw = isAbsolute(file) ? file : `${process.cwd()}${sep}${file}`;
      const input = sep === '\\' ? raw.replaceAll('/', sep) : raw;
      const { root } = parse(input);
      let physical = fs.realpathSync.native(root);
      const paths = [];
      for (const part of input.slice(root.length).split(sep)) {
        if (part === '' || part === '.') {
          continue;
        }
        if (part === '..') {
          physical = dirname(physical);
          continue;
        }
        const requested = join(physical, part);
        if (fs.lstatSync(requested).isSymbolicLink()) {
          paths.push(requested);
        }
        physical = fs.realpathSync.native(requested);
      }
      return [...new Set([...paths, physical])];
    } catch {
      return undefined;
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
          recordPaths(path);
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
      recordPaths(path);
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
    recordPath(file);
  }
  Module._cache = new Proxy(Module._cache, {
    get(cache, file, receiver) {
      const value = Reflect.get(cache, file, receiver);
      const frame = frames.at(-1);
      if (
        frame &&
        !frame.started &&
        typeof file === 'string' &&
        isAbsolute(file)
      ) {
        frame.finalFile = file;
      }
      return value;
    },
    set(cache, file, value) {
      const changed = Reflect.set(cache, file, value);
      const frame = frames.at(-1);
      if (frame && changed && typeof file === 'string' && isAbsolute(file)) {
        frame.finalFile = file;
        frame.started = true;
      }
      if (changed && typeof file === 'string') {
        recordPath(file);
      }
      return changed;
    },
  });
  const load = Module._load;
  Module._load = function (request, ...rest) {
    const aliases = JSON.parse(process.env.ISOMER_BENCH_ALIAS ?? '{}');
    const destination = Object.hasOwn(aliases, request)
      ? aliases[request]
      : request;
    const frame = { request: destination, parent: rest[0], owners: [] };
    frames.push(frame);
    try {
      const result = load.call(this, request, ...rest);
      if (frame.finalFile !== undefined) {
        recordRequest(destination, frame.parent?.filename, frame.finalFile);
      }
      return result;
    } finally {
      for (const { file, manifest } of frame.owners) {
        if (file === frame.finalFile) {
          recordPath(manifest);
          recordRequest(destination, frame.parent?.filename, manifest);
        }
      }
      frames.pop();
    }
  };
}
