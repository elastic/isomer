/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isRecord } from '../model/is_record';

const EMPTY: Record<string, unknown> = {
  string: '',
  number: 0,
  integer: 0,
  boolean: false,
  array: [],
};

const seedValue = (schema: unknown): unknown => {
  if (!isRecord(schema)) {
    return null;
  }
  if ('default' in schema) {
    return schema.default;
  }
  if ('const' in schema) {
    return schema.const;
  }
  if (Array.isArray(schema.enum) && schema.enum.length) {
    return schema.enum[0];
  }
  const branch = [schema.anyOf, schema.oneOf].find(
    (branches) => Array.isArray(branches) && branches.length
  );
  if (Array.isArray(branch)) {
    return seedValue(branch[0]);
  }
  // `type` is an array for some nullable schemas; seed from its first non-null member.
  const members: unknown[] = Array.isArray(schema.type)
    ? schema.type
    : [schema.type];
  const type = members.find((member) => member !== 'null');
  return type === 'object' ? seedObject(schema) : (EMPTY[String(type)] ?? null);
};

const seedObject = ({ properties, required }: Record<string, unknown>) =>
  isRecord(properties)
    ? Object.fromEntries(
        Object.entries(properties)
          .filter(
            ([key, value]) =>
              (Array.isArray(required) && required.includes(key)) ||
              (isRecord(value) && 'default' in value)
          )
          .map(([key, value]) => [key, seedValue(value)])
      )
    : {};

/** A starting input for a view: its required properties, and any with a default, filled with empty values. */
export const seedInput = (inputSchema: Record<string, unknown> | undefined) =>
  inputSchema ? seedObject(inputSchema) : {};
