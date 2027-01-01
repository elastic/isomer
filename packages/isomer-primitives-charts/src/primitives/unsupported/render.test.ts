/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition, PrimitiveNode } from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../../pack';

import { unsupportedVega } from './examples';
import type { UnsupportedNode } from './schema';

const view = (node: PrimitiveNode): Composition => ({
  type: 'view',
  body: [node],
});

describe('unsupported', () => {
  const runtime = createIsomerRuntime({ packs: [chartsPack] });

  it('writes Markdown with the reason and the link', () => {
    expect(
      runtime.surfaces.markdown.render(view(unsupportedVega), {
        heading: false,
      })
    ).toBe(
      // `md` escapes the title's leading bracket.
      `**\\[Logs] Visitors by OS**: ${unsupportedVega.reason}\n\n[${unsupportedVega.link?.label}](${unsupportedVega.link?.href})`
    );
  });

  it('draws a note with the title, reason and link', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        runtime.surfaces.react.render(view(unsupportedVega), { heading: false })
      )
    );
    expect(html).toContain('role="note"');
    expect(html).toContain(unsupportedVega.reason);
    expect(html).toContain(`href="${unsupportedVega.link?.href}"`);
  });

  it('styles through its distillery, emitting only the rules it draws', () => {
    const { body, css } = runtime.surfaces.html.render(view(unsupportedVega));
    expect(body).toContain('class="chartsUnsupported-root"');
    expect(css).toContain('.chartsUnsupported-root{');
    expect(css).toContain('border:1px dashed currentColor');
    expect(css).not.toContain('chartsGrid');
  });

  // `react` skips validation, so its node may carry any href.
  it('drops a link that fails the navigation policy', () => {
    const node: UnsupportedNode = {
      ...unsupportedVega,
      link: { label: 'Open', href: 'javascript:alert(1)' },
    };
    const unsafe = view(node);
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        runtime.surfaces.react.render(unsafe, { heading: false })
      )
    );
    expect(html).toContain(unsupportedVega.reason);
    expect(html).not.toContain('<a');
  });

  it('keeps an authored fragment link', () => {
    const node: UnsupportedNode = {
      ...unsupportedVega,
      link: { label: 'Open', href: '#' },
    };
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        runtime.surfaces.react.render(view(node), { heading: false })
      )
    );
    expect(html).toContain('href="#"');
  });
});
