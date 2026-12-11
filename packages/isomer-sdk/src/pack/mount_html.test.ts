/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import { embedScript } from '../render/html/enhancements';

import { mountHtml } from './enhancements';

const rendered = `<section class="isomer"><p>x</p><script data-isomer-script="">${embedScript(
  'root.setAttribute("data-ran", String(Number(root.getAttribute("data-ran") || 0) + 1));'
)}</script><script>document.body.setAttribute("data-foreign", "");</script></section>`;

describe('mountHtml', () => {
  it('runs the embedded script once against its section, which innerHTML does not', () => {
    const inner = document.body.appendChild(document.createElement('div'));
    const mounted = document.body.appendChild(document.createElement('div'));

    inner.innerHTML = rendered;
    mountHtml(mounted, rendered);

    expect(inner.querySelector('section')!.hasAttribute('data-ran')).toBe(
      false
    );
    expect(mounted.querySelector('section')!.getAttribute('data-ran')).toBe(
      '1'
    );
    expect(mounted.querySelector('p')!.textContent).toBe('x');
    expect(document.body.hasAttribute('data-foreign')).toBe(false);
  });
});
