/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const FOUND = 1;
const COMPATIBLE = 2;
const WIDTH = 65536;

const createDiagnosticMatcher = (patterns) => {
  const edges = new Map();
  const fallback = [0];
  const flags = [0];
  const first = [-1];
  const sibling = [-1];
  const character = [0];
  for (const { message, compatible } of patterns) {
    if (message === '') {
      continue;
    }
    let state = 0;
    for (let index = 0; index < message.length; index++) {
      const unit = message.charCodeAt(index);
      const key = state * WIDTH + unit;
      let next = edges.get(key);
      if (next === undefined) {
        next = fallback.length;
        edges.set(key, next);
        fallback.push(0);
        flags.push(0);
        first.push(-1);
        sibling.push(first[state]);
        character.push(unit);
        first[state] = next;
      }
      state = next;
    }
    flags[state] |= compatible ? FOUND | COMPATIBLE : FOUND;
  }
  const queue = [];
  for (let state = first[0]; state !== -1; state = sibling[state]) {
    queue.push(state);
  }
  for (let index = 0; index < queue.length; index++) {
    const state = queue[index];
    for (let next = first[state]; next !== -1; next = sibling[next]) {
      const unit = character[next];
      let fail = fallback[state];
      while (fail !== 0 && !edges.has(fail * WIDTH + unit)) {
        fail = fallback[fail];
      }
      fallback[next] = edges.get(fail * WIDTH + unit) ?? 0;
      flags[next] |= flags[fallback[next]];
      queue.push(next);
    }
  }
  return (message) => {
    let state = 0;
    let found = 0;
    for (let index = 0; index < message.length; index++) {
      const unit = message.charCodeAt(index);
      while (state !== 0 && !edges.has(state * WIDTH + unit)) {
        state = fallback[state];
      }
      state = edges.get(state * WIDTH + unit) ?? 0;
      found |= flags[state];
      if (found & COMPATIBLE) {
        break;
      }
    }
    return {
      found: Boolean(found & FOUND),
      compatible: Boolean(found & COMPATIBLE),
    };
  };
};
module.exports = { createDiagnosticMatcher };
