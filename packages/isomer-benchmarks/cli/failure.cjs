/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const failureMessage = (error) => {
  try {
    return String(error?.message ?? error);
  } catch {
    return undefined;
  }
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
    try {
      if (current?.cause !== undefined) {
        pending.push(current.cause);
      }
      if (current instanceof AggregateError) {
        pending.push(...current.errors);
      }
    } catch {
      continue;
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
