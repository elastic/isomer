/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment jsdom

import {
  slideDeckPrimitives,
  slidesPack,
} from '@elastic/isomer-primitives-slides';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { Composition } from '@elastic/isomer-sdk';
import { describe, expect, it, vi } from 'vitest';

import {
  appErrorHtml,
  appErrorResult,
  appResult,
  buildIsomerAppShell,
  createIsomerAppResource,
  ISOMER_APP_HTML_META_KEY,
  ISOMER_APP_MIME_TYPE,
  ISOMER_APP_URI,
  type IsomerAppHostRenderOptions,
  type IsomerAppHostRenderRuntime,
  type IsomerAppRenderOptions,
  type IsomerAppRuntime,
  isomerAppToolMeta,
  renderAppResult,
} from './app';
import type { IsomerToolResult } from './types';

interface Message {
  jsonrpc: string;
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
}

/** The shell in an iframe whose parent is the host: what it posts there is recorded, and `dispatch` posts to it as the host. */
const openShell = () => {
  const posted: Message[] = [];
  const frame = document.body.appendChild(document.createElement('iframe'));
  const view = frame.contentWindow!;
  const host = view.parent;
  host.postMessage = (message: unknown) => {
    posted.push(message as Message);
  };
  view.document.open();
  view.document.write(buildIsomerAppShell());
  view.document.close();
  const dispatch = (data: unknown, source: MessageEventSource | null = host) =>
    view.dispatchEvent(new MessageEvent('message', { data, source }));
  const initialize = async (result: Record<string, unknown> = {}) => {
    const { id } = posted.find(({ method }) => method === 'ui/initialize')!;
    dispatch({ jsonrpc: '2.0', id, result });
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const sendResult = (
    params: object,
    source: MessageEventSource | null = host
  ) =>
    dispatch(
      { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params },
      source
    );
  return {
    window: view,
    posted,
    dispatch,
    initialize,
    sendResult,
    app: view.document.getElementById('isomer-app')!,
  };
};

const runtime = createIsomerRuntime({ packs: [slidesPack] });

const command = slideDeckPrimitives.find(({ type }) => type === 'slideCommand')!
  .examples[0];

const withCommand = {
  type: 'composition',
  title: 'Install',
  body: [command],
} as Composition;

describe('isomerAppToolMeta', () => {
  it('links the shell under both the nested and the flat key', () => {
    expect(isomerAppToolMeta()).toEqual({
      ui: { resourceUri: ISOMER_APP_URI },
      'ui/resourceUri': ISOMER_APP_URI,
    });
    expect(isomerAppToolMeta('ui://host/view')['ui/resourceUri']).toBe(
      'ui://host/view'
    );
  });
});

describe('createIsomerAppResource', () => {
  it('serves the shell as an MCP App page', () => {
    const resource = createIsomerAppResource();
    expect(resource.uri).toBe(ISOMER_APP_URI);
    expect(resource.mimeType).toBe(ISOMER_APP_MIME_TYPE);
    expect(resource._meta).toEqual({
      ui: { prefersBorder: false, permissions: { clipboardWrite: {} } },
    });
    expect(resource.read()).toBe(buildIsomerAppShell());
  });
});

describe('renderAppResult', () => {
  it('gives the model Markdown and the view HTML, never structuredContent', () => {
    const result = renderAppResult(runtime, withCommand);
    expect(result).not.toHaveProperty('structuredContent');
    expect(result.content).toEqual([
      {
        type: 'text',
        text: runtime.surfaces.markdown.render(withCommand, { heading: true }),
      },
    ]);
    const html = result._meta?.[ISOMER_APP_HTML_META_KEY] as string;
    expect(html).toContain('<style');
    expect(html).toContain('Install');
  });

  it('turns on every enhancement the packs declare', () => {
    const html = renderAppResult(runtime, withCommand)._meta?.[
      ISOMER_APP_HTML_META_KEY
    ] as string;
    expect(html).toContain('data-isomer-script');
    expect(runtime.surfaces.html.render(withCommand).html).not.toContain(
      'data-isomer-script'
    );
  });

  it('takes a value typed as IsomerAppRenderOptions and stays synchronous', () => {
    const forward = (options: IsomerAppRenderOptions): IsomerToolResult =>
      renderAppResult(runtime, withCommand, options);
    const forwardTo = (
      markdownRuntime: IsomerAppRuntime,
      options: IsomerAppRenderOptions
    ): IsomerToolResult =>
      renderAppResult(markdownRuntime, withCommand, options);
    const forwardHost = (
      markdownRuntime: IsomerAppHostRenderRuntime,
      options: IsomerAppHostRenderOptions
    ) => renderAppResult(markdownRuntime, withCommand, options);
    expect(forwardTo(runtime, {})).toEqual(forward({}));
    expect(forwardHost(runtime, { renderHtml: () => '' })).toBeDefined();
    expect(forward({ heading: false }).content).toEqual([
      {
        type: 'text',
        text: runtime.surfaces.markdown.render(withCommand, { heading: false }),
      },
    ]);
  });

  it('renders through an async host renderer to the same result shape', async () => {
    const markdownOnly = { surfaces: { markdown: runtime.surfaces.markdown } };
    const result = await renderAppResult(markdownOnly, withCommand, {
      renderHtml: (composition, options) =>
        Promise.resolve(
          runtime.surfaces.html.render(composition, options).html
        ),
    });
    expect(result).toEqual(renderAppResult(runtime, withCommand));
  });

  it('hands the host renderer the options the shell needs', () => {
    const calls: unknown[] = [];
    const result = renderAppResult(runtime, withCommand, {
      theme: 'dark',
      heading: false,
      renderHtml: (composition, options) => {
        calls.push([composition, options]);
        return '<p>host</p>';
      },
    });
    expect(calls).toEqual([
      [
        withCommand,
        { css: 'inline', heading: false, enhancements: true, theme: 'dark' },
      ],
    ]);
    expect(result._meta?.[ISOMER_APP_HTML_META_KEY]).toBe('<p>host</p>');
    expect(result.content).toEqual([
      {
        type: 'text',
        text: runtime.surfaces.markdown.render(withCommand, { heading: false }),
      },
    ]);
  });

  const markdownUnused = {
    render: () => {
      throw new Error('the Markdown surface was rendered');
    },
  };

  it('gives the model the chosen surface, with the heading, and never renders Markdown', () => {
    const surfaces = { ...runtime.surfaces, markdown: markdownUnused };
    const text = renderAppResult({ surfaces }, withCommand, {
      surface: 'text',
      heading: false,
    });
    expect(text.content).toEqual([
      {
        type: 'text',
        text: runtime.surfaces.text.render(withCommand, { heading: false }),
      },
    ]);
    expect(text._meta?.[ISOMER_APP_HTML_META_KEY]).toBe(
      renderAppResult(runtime, withCommand, { heading: false })._meta?.[
        ISOMER_APP_HTML_META_KEY
      ]
    );

    const slack = renderAppResult({ surfaces }, withCommand, {
      surface: 'slack',
    });
    expect(slack.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify(
          runtime.surfaces.slack.render(withCommand, { heading: true }),
          null,
          2
        ),
      },
    ]);
    expect(slack._meta?.[ISOMER_APP_HTML_META_KEY]).toContain('Install');
  });

  it('needs only the chosen surface beside a host renderer', async () => {
    const slackOnly = { surfaces: { slack: runtime.surfaces.slack } };
    const result = await renderAppResult(slackOnly, withCommand, {
      surface: 'slack',
      renderHtml: () => Promise.resolve('<p>host</p>'),
    });
    expect(result).toEqual({
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            runtime.surfaces.slack.render(withCommand),
            null,
            2
          ),
        },
      ],
      _meta: { [ISOMER_APP_HTML_META_KEY]: '<p>host</p>' },
    });
    const markdownOnly = { surfaces: { markdown: runtime.surfaces.markdown } };
    const slackOptions: IsomerAppHostRenderOptions<'slack'> = {
      surface: 'slack',
      renderHtml: () => '',
    };
    // @ts-expect-error Without Markdown, the surface must be named.
    const unnamed: IsomerAppHostRenderOptions<'slack'> = {
      renderHtml: () => '',
    };
    expect([slackOptions, unnamed]).toHaveLength(2);
    const slackAndHtml = {
      surfaces: { slack: runtime.surfaces.slack, html: runtime.surfaces.html },
    };
    expect(() =>
      // @ts-expect-error Without Markdown, the options must name the surface.
      renderAppResult<'slack'>(slackAndHtml, withCommand)
    ).toThrow();
    expect(() =>
      // @ts-expect-error The runtime has no slack surface.
      renderAppResult(markdownOnly, withCommand, {
        surface: 'slack',
        renderHtml: () => '',
      })
    ).toThrow();
  });

  it('falls back to the runtime HTML when a sync host renderer throws', () => {
    const failure = new Error('busy');
    const errors: unknown[] = [];
    const result = renderAppResult(runtime, withCommand, {
      renderHtml: () => {
        throw failure;
      },
      onRenderHtmlError: (error) => errors.push(error),
    });
    expect(result).toEqual(renderAppResult(runtime, withCommand));
    expect(errors).toEqual([failure]);
  });

  it('falls back to the runtime HTML when an async host renderer rejects', async () => {
    const failure = new Error('crashed');
    const errors: unknown[] = [];
    const result = await renderAppResult(runtime, withCommand, {
      theme: 'dark',
      renderHtml: () => Promise.reject(failure),
      onRenderHtmlError: (error) => errors.push(error),
    });
    expect(result).toEqual(
      renderAppResult(runtime, withCommand, { theme: 'dark' })
    );
    expect(errors).toEqual([failure]);
  });

  it('still fails when the runtime has no HTML surface to fall back to', async () => {
    const markdownOnly = { surfaces: { markdown: runtime.surfaces.markdown } };
    const failure = new Error('timed out');
    const errors: unknown[] = [];
    const onRenderHtmlError = (error: unknown) => errors.push(error);
    expect(() =>
      renderAppResult(markdownOnly, withCommand, {
        renderHtml: () => {
          throw failure;
        },
        onRenderHtmlError,
      })
    ).toThrow(failure);
    await expect(
      renderAppResult(markdownOnly, withCommand, {
        renderHtml: () => Promise.reject(failure),
        onRenderHtmlError,
      })
    ).rejects.toBe(failure);
    expect(errors).toEqual([]);
  });
});

describe('renderAppResult on an invalid composition', () => {
  const invalid = {
    type: 'composition',
    body: [{ type: 'no-such-primitive' }],
  } as unknown as Composition;

  const expectFailure = (result: IsomerToolResult) => {
    expect(result.isError).toBe(true);
    const { error, errors } = JSON.parse(
      (result.content[0] as { text: string }).text
    ) as { error: string; errors: string[] };
    expect(errors.length).toBeGreaterThan(0);
    expect(result._meta?.[ISOMER_APP_HTML_META_KEY]).toBe(
      appErrorHtml(`${error} ${errors[0]}`)
    );
  };

  it('answers with the findings rather than throwing', () => {
    expectFailure(renderAppResult(runtime, invalid));
    expectFailure(renderAppResult(runtime, invalid, { surface: 'slack' }));
  });

  it('never calls the host renderer, and answers synchronously', async () => {
    const renderHtml = vi.fn(() => '<p>host</p>');
    expectFailure(renderAppResult(runtime, invalid, { renderHtml }));
    const asyncRenderHtml = vi.fn(() => Promise.resolve('<p>host</p>'));
    const result = renderAppResult(runtime, invalid, {
      renderHtml: asyncRenderHtml,
    });
    expect(result).not.toBeInstanceOf(Promise);
    expectFailure(await result);
    expect(renderHtml).not.toHaveBeenCalled();
    expect(asyncRenderHtml).not.toHaveBeenCalled();
  });

  it('still throws what is not a validation failure', () => {
    const failure = new Error('down');
    const broken = {
      surfaces: {
        markdown: {
          render: () => {
            throw failure;
          },
        },
        html: runtime.surfaces.html,
      },
    };
    expect(() => renderAppResult(broken, withCommand)).toThrow(failure);
  });
});

describe('appErrorHtml', () => {
  it('escapes the message into an alert', () => {
    const html = appErrorHtml(`<b>"a" & 'b'</b>`);
    expect(html).toMatch(/^<p role="alert"[^>]*>/);
    expect(html).toContain(
      '&lt;b&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/b&gt;</p>'
    );
    expect(html).not.toContain('<b>');
  });
});

describe('appErrorResult', () => {
  it('fails with the message for the model and its notice for the shell', () => {
    expect(appErrorResult('<i>offline</i>')).toEqual({
      content: [{ type: 'text', text: '<i>offline</i>' }],
      isError: true,
      _meta: { [ISOMER_APP_HTML_META_KEY]: appErrorHtml('<i>offline</i>') },
    });
  });
});

describe('the shell', () => {
  it('initializes, then reports itself initialized with its size', async () => {
    const { posted, initialize, window } = openShell();
    expect(posted).toEqual([
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'ui/initialize',
        params: {
          appInfo: { name: 'isomer', version: '1.0.0' },
          appCapabilities: {},
          protocolVersion: '2026-01-26',
        },
      },
    ]);
    await initialize({ hostContext: { theme: 'dark' } });
    expect(posted.slice(1).map(({ method }) => method)).toEqual([
      'ui/notifications/initialized',
      'ui/notifications/size-changed',
    ]);
    expect(window.document.documentElement.style.colorScheme).toBe('dark');
  });

  it('mounts the result’s HTML and runs its enhancement script once', async () => {
    const shell = openShell();
    await shell.initialize();
    const html = `<section class="isomer"><p>view</p><script data-isomer-script="">(function (root) { root.setAttribute('data-ran', String(Number(root.getAttribute('data-ran') || 0) + 1)); })(document.currentScript.parentElement);</script></section>`;
    shell.sendResult({
      content: [{ type: 'text', text: 'markdown' }],
      _meta: { [ISOMER_APP_HTML_META_KEY]: html },
    });
    expect(shell.app.querySelector('p')!.textContent).toBe('view');
    expect(shell.app.querySelector('section')!.getAttribute('data-ran')).toBe(
      '1'
    );
  });

  it('mounts the HTML of a real render', async () => {
    const shell = openShell();
    await shell.initialize();
    shell.sendResult(renderAppResult(runtime, withCommand));
    expect(shell.app.querySelector('.isomer')).not.toBeNull();
    expect(shell.app.textContent).toContain('Install');
  });

  it('ignores HTML outside `_meta`, and messages from anything but its parent', async () => {
    const shell = openShell();
    await shell.initialize();
    shell.sendResult({ structuredContent: { html: '<p>model</p>' } });
    shell.sendResult(appResult('markdown', '<p>other</p>'), null);
    expect(shell.app.innerHTML).toBe('');
  });

  it('clears the view when a later result has no HTML', async () => {
    const shell = openShell();
    await shell.initialize();
    shell.sendResult(appResult('markdown', '<p>first</p>'));
    shell.sendResult({ content: [{ type: 'text', text: 'failed' }] });
    expect(shell.app.innerHTML).toBe('');
  });

  it('shows a failed result’s notice rather than an empty view', async () => {
    const shell = openShell();
    await shell.initialize();
    shell.sendResult(appErrorResult('<b>offline</b>'));
    const alert = shell.app.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('<b>offline</b>');
    expect(shell.app.querySelector('b')).toBeNull();
  });

  it('opens a web link through the host, and leaves an in-page one alone', async () => {
    const shell = openShell();
    await shell.initialize();
    shell.sendResult(
      appResult(
        'markdown',
        '<a id="out" href="https://example.com/docs"><span>docs</span></a><a id="in" href="#top">top</a>'
      )
    );
    // Records whether the shell cancelled the click, then cancels it so jsdom does not navigate.
    const click = (selector: string) => {
      let prevented = false;
      shell.window.addEventListener(
        'click',
        (event) => {
          prevented = event.defaultPrevented;
          event.preventDefault();
        },
        { once: true }
      );
      shell.app
        .querySelector(selector)!
        .dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true })
        );
      return prevented;
    };
    expect(click('#out span')).toBe(true);
    expect(click('#in')).toBe(false);
    expect(shell.posted.at(-1)).toMatchObject({
      method: 'ui/open-link',
      params: { url: 'https://example.com/docs' },
    });
    expect(
      shell.posted.filter(({ method }) => method === 'ui/open-link')
    ).toHaveLength(1);
  });

  it('answers ping and teardown', async () => {
    const shell = openShell();
    await shell.initialize();
    shell.dispatch({ jsonrpc: '2.0', id: 7, method: 'ping' });
    shell.dispatch({
      jsonrpc: '2.0',
      id: 8,
      method: 'ui/resource-teardown',
      params: { reason: 'closed' },
    });
    expect(shell.posted.slice(-2)).toEqual([
      { jsonrpc: '2.0', id: 7, result: {} },
      { jsonrpc: '2.0', id: 8, result: {} },
    ]);
  });

  it('applies a theme the host changes later', async () => {
    const shell = openShell();
    await shell.initialize();
    shell.dispatch({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { theme: 'light' },
    });
    expect(shell.window.document.documentElement.style.colorScheme).toBe(
      'light'
    );
  });
});
