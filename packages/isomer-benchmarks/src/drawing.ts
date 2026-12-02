/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'node:crypto';

import type { ReactNode } from 'react';

type ReactApi = Pick<typeof import('react'), 'createElement' | 'Fragment'>;

const hasMarkup = (html: string): boolean => {
  let offset = 0;
  while (offset < html.length) {
    const comment = html.indexOf('<!--', offset);
    if (comment === -1) {
      return html.slice(offset).trim().length > 0;
    }
    if (html.slice(offset, comment).trim().length > 0) {
      return true;
    }
    const end = html.indexOf('-->', comment + 4);
    if (end === -1) {
      return false;
    }
    offset = end + 3;
  }
  return false;
};

export const createDrawingTracker = ({ createElement, Fragment }: ReactApi) => {
  const prefix = randomUUID();
  const attribute = '<template data-isomer-bench-probe="';
  const needle = `${attribute}${prefix}-`;
  let sequence = 0;
  const wrap = (nodeId: string, drawing: unknown): ReactNode => {
    const id = sequence++;
    const marker = (kind: 'start' | 'end') => {
      const token = `${prefix}-${id}-${kind}-${Buffer.from(nodeId).toString('base64url')}`;
      return createElement('template', { 'data-isomer-bench-probe': token });
    };
    return createElement(
      Fragment,
      null,
      marker('start'),
      drawing as ReactNode,
      marker('end')
    );
  };
  const inspect = (html: string) => {
    const drawn = new Set<string>();
    const attempted = new Set<string>();
    const output: string[] = [];
    const active: { id: number; nodeId: string; parts: string[] }[] = [];
    const append = (part: string) => {
      output.push(part);
      for (const frame of active) {
        frame.parts.push(part);
      }
    };
    let offset = 0;
    while (offset < html.length) {
      const start = html.indexOf(needle, offset);
      if (start === -1) {
        break;
      }
      const quote = html.indexOf('"', start + attribute.length);
      const close = html.indexOf('</template>', quote);
      if (quote === -1 || close === -1) {
        break;
      }
      const parts = html.slice(start + needle.length, quote).split('-');
      const id = Number(parts.shift());
      const kind = parts.shift();
      if (!Number.isInteger(id) || (kind !== 'start' && kind !== 'end')) {
        append(html.slice(offset, close + 11));
        offset = close + 11;
        continue;
      }
      const nodeId = Buffer.from(parts.join('-'), 'base64url').toString('utf8');
      append(html.slice(offset, start));
      if (kind === 'start') {
        attempted.add(nodeId);
        active.push({ id, nodeId, parts: [] });
      } else {
        const index = active.map((frame) => frame.id).lastIndexOf(id);
        const frame = index === -1 ? undefined : active.splice(index, 1)[0];
        if (frame !== undefined && hasMarkup(frame.parts.join(''))) {
          drawn.add(frame.nodeId);
        }
      }
      offset = close + 11;
    }
    append(html.slice(offset));
    return { html: output.join(''), drawn, attempted };
  };
  return { wrap, inspect };
};
