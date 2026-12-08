/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment node

import type { IncomingMessage } from 'node:http';

import { describe, expect, it } from 'vitest';

import { isLoopbackHost, isSameOrigin } from './dev_server';

describe('isSameOrigin', () => {
  const request = (headers: IncomingMessage['headers']) =>
    ({ headers }) as IncomingMessage;

  it('accepts the Studio page’s own origin', () => {
    expect(
      isSameOrigin(
        request({ host: '127.0.0.1:5179', origin: 'http://127.0.0.1:5179' })
      )
    ).toBe(true);
  });

  it.each([
    { host: '127.0.0.1:5179' },
    { host: '127.0.0.1:5179', origin: 'https://attacker.example' },
    { host: '127.0.0.1:5179', origin: 'http://localhost:5179' },
    { host: '127.0.0.1:5179', origin: 'null' },
  ])('rejects %j', (headers) => {
    expect(isSameOrigin(request(headers))).toBe(false);
  });
});

describe('isLoopbackHost', () => {
  it.each(['127.0.0.1:5179', 'localhost:5179', 'localhost', '[::1]:5179'])(
    'accepts %s',
    (host) => {
      expect(isLoopbackHost(host)).toBe(true);
    }
  );

  it.each([
    undefined,
    '',
    'attacker.example:5179',
    'localhost.attacker.example',
    '127.0.0.1.nip.io:5179',
  ])('rejects %s', (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });
});
