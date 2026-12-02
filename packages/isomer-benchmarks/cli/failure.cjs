/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const {
  types: { isProxy },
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
const failureMessage = (error) => {
  const value =
    error !== null && ['object', 'function'].includes(typeof error)
      ? data(error, 'message')
      : error;
  return value !== null && ['object', 'function'].includes(typeof value)
    ? undefined
    : value === undefined && error !== undefined
      ? undefined
      : text(value);
};
const inspectFailure = (error) => {
  const pending = [error];
  const seen = new Set();
  const messages = [];
  for (const current of pending) {
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    messages.push(failureMessage(current));
    const cause = data(current, 'cause');
    if (cause !== undefined) {
      pending.push(cause);
    }
    const errors = data(current, 'errors');
    if (Array.isArray(errors) && !isProxy(errors)) {
      for (let index = 0; index < errors.length; index++) {
        const item = data(errors, text(index));
        if (item !== undefined) {
          pending.push(item);
        }
      }
    }
  }
  return messages;
};
const failureCauses = (error) =>
  inspectFailure(error)
    .slice(1)
    .filter((message) => message !== undefined);
const failureMessages = (error) =>
  inspectFailure(error).filter((message) => message !== undefined);
module.exports = { failureMessage, failureCauses, failureMessages };
