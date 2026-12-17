/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment jsdom

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  definePrimitive,
  definePrimitivePack,
  type PackDistillery,
  type PrimitiveNode,
  type StyledRenderContext,
  type StyleHandle,
} from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  type CoreIsomerRuntime,
  createCoreIsomerRuntime,
  createIsomerRuntime,
} from '../assemble';

interface BoxNode extends PrimitiveNode {
  type: 'box';
  text: string;
}

const handle = { key: 'root', readableName: 'box-root', moduleName: 'box' };

/** A stand-in Distillery that renders one rule per handle a collector saw. */
const distillery: PackDistillery = {
  registry: {
    module: (name) => (name === 'box' ? { handleList: [handle] } : undefined),
  },
  artifactCollector: () => {
    const used = new Set<string>();
    return Object.assign(
      {
        useHandles: (handles: readonly { readableName: string }[]) =>
          handles.forEach(({ readableName }) => used.add(readableName)),
      },
      { used }
    );
  },
  renderStyles: (collector) =>
    [...(collector as unknown as { used: Set<string> }).used]
      .map((name) => `.${name}{color:red}`)
      .join(''),
};

const boxPrimitive = definePrimitive<BoxNode>({
  type: 'box',
  catalog: {
    type: 'box',
    purpose: 'A styled box.',
    useWhen: ['A test needs a styled node.'],
    avoidWhen: ['Always, outside tests.'],
    example: { type: 'box', text: 'Box' },
  },
  examples: [{ type: 'box', text: 'Box' }],
  schema: z.object({ type: z.literal('box'), text: z.string() }),
  renderers: {
    react: (node, { context }) => {
      const { resolveClassName, onEvent } = context as {
        resolveClassName?: (...handles: StyleHandle[]) => string;
        onEvent?: unknown;
      };
      return createElement(
        'p',
        {
          className: resolveClassName?.(handle),
          'data-event': onEvent ? 'yes' : 'no',
        },
        node.text
      );
    },
    text: (node) => node.text,
    markdown: (node) => md.paragraph(node.text),
  },
});

const styledPack = definePrimitivePack({
  id: 'test.styled',
  primitives: [boxPrimitive],
  distillery,
});

const box: BoxNode = { type: 'box', text: 'Box' };

const styleText = () =>
  [...document.querySelectorAll('style')].map(({ textContent }) => textContent);

describe('react surface styling', () => {
  afterEach(() => {
    document.head.replaceChildren();
    vi.restoreAllMocks();
  });

  it("styles a render that passes no context through the pack's adapter", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const runtime = createIsomerRuntime({ packs: [styledPack] });

    const markup = renderToStaticMarkup(runtime.surfaces.react.renderNode(box));

    expect(markup).toContain('class="box-root"');
    await Promise.resolve();
    expect(styleText()).toEqual(['.box-root{color:red}']);
  });

  it("fills only the fields a render's context leaves out", () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
      packs: [styledPack],
    });

    expect(
      renderToStaticMarkup(
        runtime.surfaces.react.renderNode(box, {
          context: { onEvent: () => undefined },
        })
      )
    ).toBe('<p class="box-root" data-event="yes">Box</p>');
    expect(
      renderToStaticMarkup(
        runtime.surfaces.react.renderNode(box, {
          context: { resolveClassName: () => 'host' },
        })
      )
    ).toBe('<p class="host" data-event="no">Box</p>');
  });

  it("fills from a live context's prototype members", () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    class LiveContext {
      #prefix = 'live';
      resolveClassName(...handles: StyleHandle[]): string {
        return handles.map(({ key }) => `${this.#prefix}-${key}`).join(' ');
      }
    }
    const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
      packs: [styledPack],
      styleAdapter: {
        createCollector: () => ({}),
        createRenderContext: () => ({}),
        renderStyles: () => '',
        createLiveRenderContext: () => new LiveContext(),
      },
    });

    expect(
      renderToStaticMarkup(
        runtime.surfaces.react.renderNode(box, {
          context: { onEvent: () => undefined },
        })
      )
    ).toBe('<p class="live-root" data-event="yes">Box</p>');
  });

  it("wraps every render when the runtime's react defaults ask, unless a render opts out", () => {
    const runtime = createIsomerRuntime({
      packs: [styledPack],
      react: { wrapper: true },
    });

    expect(
      renderToStaticMarkup(runtime.surfaces.react.renderNode(box))
    ).toMatch(/^<section class="isomer framed"/);
    expect(
      renderToStaticMarkup(
        runtime.surfaces.react.renderNode(box, { wrapper: { fluid: true } })
      )
    ).toMatch(/^<section class="isomer[^"]* fluid"/);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(
      renderToStaticMarkup(
        runtime.surfaces.react.renderNode(box, { wrapper: false })
      )
    ).toBe('<p class="box-root" data-event="no">Box</p>');
  });

  it('warns once per runtime when a styled render has no wrapper', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const runtime = createIsomerRuntime({ packs: [styledPack] });

    renderToStaticMarkup(
      runtime.surfaces.react.renderNode(box, { wrapper: true })
    );
    expect(warn).not.toHaveBeenCalled();
    renderToStaticMarkup(runtime.surfaces.react.renderNode(box));
    renderToStaticMarkup(runtime.surfaces.react.renderNode(box));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('without `wrapper`');
  });

  it.each<
    [
      string,
      (options: {
        packs: [typeof styledPack];
      }) => CoreIsomerRuntime<unknown, StyledRenderContext>,
    ]
  >([
    ['createIsomerRuntime', createIsomerRuntime<unknown, StyledRenderContext>],
    [
      'createCoreIsomerRuntime',
      createCoreIsomerRuntime<unknown, StyledRenderContext>,
    ],
  ])(
    "%s hands out the adapter's live context for a shadow root, whose CSS stays in that root",
    async (_, create) => {
      const runtime = create({ packs: [styledPack] });
      const shadow = document
        .createElement('div')
        .attachShadow({ mode: 'open' });
      const context = runtime.surfaces.react.createLiveRenderContext?.(shadow);

      expect(
        renderToStaticMarkup(
          runtime.surfaces.react.renderNode(box, {
            context: context ?? {},
            wrapper: true,
          })
        )
      ).toContain('class="box-root"');
      await Promise.resolve();
      expect(
        [...shadow.querySelectorAll('style')].map(
          ({ textContent }) => textContent
        )
      ).toEqual(['.box-root{color:red}']);
      expect(styleText()).toEqual([]);
    }
  );

  it('does not warn for a runtime with no style adapter', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const runtime = createIsomerRuntime({
      packs: [
        definePrimitivePack({ id: 'test.plain', primitives: [boxPrimitive] }),
      ],
    });

    expect(renderToStaticMarkup(runtime.surfaces.react.renderNode(box))).toBe(
      '<p data-event="no">Box</p>'
    );
    expect(warn).not.toHaveBeenCalled();
    expect(runtime.surfaces.react.createLiveRenderContext).toBeUndefined();
  });
});
