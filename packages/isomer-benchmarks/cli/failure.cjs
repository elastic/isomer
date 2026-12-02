/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const {
  types: { isProxy, isNativeError },
} = require('node:util');
const descriptor = Object.getOwnPropertyDescriptor;
const text = String;
const data = (value, key) => {
  if (
    value === null ||
    !['object', 'function'].includes(typeof value) ||
    isProxy(value)
  ) {
    return undefined;
  }
  const own = descriptor(value, key);
  return own && Object.hasOwn(own, 'value') ? own.value : undefined;
};
const failureMessage = (error, accessors = true) => {
  let value = error;
  if (error !== null && ['object', 'function'].includes(typeof error)) {
    if (isProxy(error)) {
      return undefined;
    }
    value = data(error, 'message');
    if (value === undefined && accessors) {
      try {
        value = error.message;
      } catch {
        return undefined;
      }
    }
    if (value === undefined) {
      return undefined;
    }
  }
  if (
    !accessors &&
    value !== null &&
    ['object', 'function'].includes(typeof value)
  ) {
    return undefined;
  }
  try {
    return text(value);
  } catch {
    return undefined;
  }
};
const inspectFailure = (error, accessors = true, rootMessage = true) => {
  const pending = [error];
  const seen = new Set();
  const messages = [];
  for (const current of pending) {
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    messages.push(
      rootMessage || current !== error
        ? failureMessage(current, accessors)
        : undefined
    );
    const cause = data(current, 'cause');
    if (cause !== undefined) {
      pending.push(cause);
    }
    const errors = data(current, 'errors');
    if (!isProxy(errors) && Array.isArray(errors)) {
      for (const key of Object.getOwnPropertyNames(errors)) {
        const index = Number(key);
        if (
          !Number.isInteger(index) ||
          index < 0 ||
          index >= 4294967295 ||
          text(index) !== key
        ) {
          continue;
        }
        const item = data(errors, key);
        if (item !== undefined) {
          pending.push(item);
        }
      }
    }
  }
  return messages;
};
const failureCauses = (error) =>
  inspectFailure(error, true, false)
    .slice(1)
    .filter((message) => message !== undefined);
const failureMessages = (error) =>
  inspectFailure(error).filter((message) => message !== undefined);
const consoleMessages = (values) =>
  values.flatMap((value) =>
    typeof value === 'string'
      ? [value]
      : !isProxy(value) && isNativeError(value)
        ? inspectFailure(value, false).filter(
            (message) => message !== undefined
          )
        : []
  );
const errorLocations = (error) =>
  ['url', 'path']
    .map((key) => data(error, key))
    .filter((value) => typeof value === 'string');
module.exports = {
  errorLocations,
  failureMessage,
  failureCauses,
  failureMessages,
  consoleMessages,
};
