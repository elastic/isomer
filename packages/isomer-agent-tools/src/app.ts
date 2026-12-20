/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition, RenderTheme } from '@elastic/isomer-sdk';

import { jsonResult, textResult } from './result';
import type {
  IsomerResource,
  IsomerToolResult,
  IsomerToolsRuntime,
} from './types';

/** The shell page's resource URI. */
export const ISOMER_APP_URI = 'ui://isomer/view';

/** The MIME type MCP Apps (2026-01-26) require of a view's resource. */
export const ISOMER_APP_MIME_TYPE = 'text/html;profile=mcp-app';

/** The tool result's `_meta` key the shell reads the rendered HTML from. */
export const ISOMER_APP_HTML_META_KEY = 'isomer/html';

const PROTOCOL_VERSION = '2026-01-26';

/** A tool's `_meta`, linking it to the shell page: `ui.resourceUri`, and the flat `ui/resourceUri` older clients read. */
export const isomerAppToolMeta = (
  resourceUri: string = ISOMER_APP_URI
): { ui: { resourceUri: string }; 'ui/resourceUri': string } => ({
  ui: { resourceUri },
  'ui/resourceUri': resourceUri,
});

// Runs in the host's iframe, so it is plain script rather than compiled source.
const shellScript = `(() => {
  const HTML_KEY = ${JSON.stringify(ISOMER_APP_HTML_META_KEY)};
  const root = document.getElementById('isomer-app');
  const pending = new Map();
  let nextId = 1;
  let reported = '';

  const post = (message) =>
    window.parent.postMessage(Object.assign({ jsonrpc: '2.0' }, message), '*');

  const request = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      post({ id, method, params });
    });

  const applyContext = (context) => {
    const theme = context && context.theme;
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.style.colorScheme = theme;
    }
  };

  const report = () => {
    const { width, height } = root.getBoundingClientRect();
    const size = { width: Math.ceil(width), height: Math.ceil(height) };
    const key = size.width + 'x' + size.height;
    if (key !== reported) {
      reported = key;
      post({ method: 'ui/notifications/size-changed', params: size });
    }
  };

  // innerHTML leaves a <script> inert, so the render's own is recreated to run.
  const mount = (result) => {
    const meta = result && result._meta;
    const html = meta && meta[HTML_KEY];
    root.innerHTML = typeof html === 'string' ? html : '';
    for (const inert of Array.from(root.querySelectorAll('script[data-isomer-script]'))) {
      const script = document.createElement('script');
      for (const { name, value } of Array.from(inert.attributes)) {
        script.setAttribute(name, value);
      }
      script.textContent = inert.textContent;
      inert.replaceWith(script);
    }
    report();
  };

  // Following a link would navigate the view's frame away, so the host opens it.
  root.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    const href = link && link.getAttribute('href');
    if (!href || href.startsWith('#') || event.defaultPrevented) {
      return;
    }
    const url = new URL(href, document.baseURI);
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') {
      event.preventDefault();
      request('ui/open-link', { url: url.href });
    }
  });

  window.addEventListener('message', (event) => {
    const data = event.source === window.parent ? event.data : undefined;
    if (!data || data.jsonrpc !== '2.0') {
      return;
    }
    if (data.method === undefined) {
      const resolve = pending.get(data.id);
      if (resolve) {
        pending.delete(data.id);
        resolve(data.result || {});
      }
      return;
    }
    switch (data.method) {
      case 'ui/notifications/tool-result':
        mount(data.params);
        break;
      case 'ui/notifications/host-context-changed':
        applyContext(data.params);
        break;
      case 'ping':
      case 'ui/resource-teardown':
        post({ id: data.id, result: {} });
        break;
    }
  });

  request('ui/initialize', {
    appInfo: { name: 'isomer', version: '1.0.0' },
    appCapabilities: {},
    protocolVersion: ${JSON.stringify(PROTOCOL_VERSION)},
  }).then((result) => {
    applyContext(result.hostContext);
    post({ method: 'ui/notifications/initialized', params: {} });
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(report).observe(root);
    }
    report();
  });
})();`;

/** The shell page: it joins the host's `ui/initialize` handshake, mounts the HTML a tool result carries under {@link ISOMER_APP_HTML_META_KEY} so its enhancements run, opens links through the host, and reports its size. */
export const buildIsomerAppShell = (): string =>
  [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<style>html,body{margin:0}#isomer-app{display:flow-root}</style>',
    '</head>',
    '<body>',
    '<div id="isomer-app"></div>',
    `<script>${shellScript}</script>`,
    '</body>',
    '</html>',
  ].join('\n');

/** Options for {@link createIsomerAppResource}. */
export interface IsomerAppResourceOptions {
  /** Defaults to {@link ISOMER_APP_URI}; must start with `ui://`. */
  uri?: string | undefined;
  /** Whether the host draws its own border and background around the view. Defaults to `false`, since a render draws its own frame. */
  prefersBorder?: boolean | undefined;
}

// Enhancements such as a Copy button write to the clipboard.
const PERMISSIONS = { clipboardWrite: {} };

/** The shell page as an MCP App resource, with `_meta.ui` for the resource's `resources/read` contents. */
export const createIsomerAppResource = ({
  uri = ISOMER_APP_URI,
  prefersBorder = false,
}: IsomerAppResourceOptions = {}): IsomerResource => ({
  name: 'isomer-app',
  uri,
  title: 'Isomer view',
  description: 'Shows the rendered view a tool result carries.',
  mimeType: ISOMER_APP_MIME_TYPE,
  _meta: { ui: { prefersBorder, permissions: PERMISSIONS } },
  read: buildIsomerAppShell,
});

/** A result the model reads as `markdown`, while the shell shows `html`. The HTML goes in `_meta`, never `structuredContent`, which some clients pass to the model. */
export const appResult = (
  markdown: string,
  html: string
): IsomerToolResult => ({
  content: [{ type: 'text', text: markdown }],
  _meta: { [ISOMER_APP_HTML_META_KEY]: html },
});

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** A short notice the shell shows when a tool has no view to show, with `message` escaped. */
export const appErrorHtml = (message: string): string =>
  `<p role="alert" style="margin:0;padding:12px 16px;font:14px/1.4 system-ui,sans-serif">${message.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!)}</p>`;

/** A failed result for a tool linked to the shell: the model reads `message`, and the shell shows it as {@link appErrorHtml} rather than an empty frame. */
export const appErrorResult = (message: string): IsomerToolResult => ({
  ...textResult(message, true),
  _meta: { [ISOMER_APP_HTML_META_KEY]: appErrorHtml(message) },
});

/** The runtime surfaces {@link renderAppResult} can give the model. */
export type IsomerAppSurface = 'markdown' | 'text' | 'slack';

/** The part of the runtime {@link renderAppResult} uses: the surface the model reads, Markdown unless `TSurface` says otherwise, and HTML. */
export interface IsomerAppRuntime<
  TSurface extends IsomerAppSurface = 'markdown',
> {
  surfaces: Pick<IsomerToolsRuntime['surfaces'], TSurface> & {
    html: NonNullable<IsomerToolsRuntime['surfaces']['html']>;
  };
}

/** The part of the runtime {@link renderAppResult} uses when the host renders the HTML: the surface the model reads, Markdown unless `TSurface` says otherwise. */
export interface IsomerAppMarkdownRuntime<
  TSurface extends IsomerAppSurface = 'markdown',
> {
  surfaces: Pick<IsomerToolsRuntime['surfaces'], TSurface>;
}

/** The HTML render options the shell needs: CSS inline, since the sandboxed view loads no external stylesheet, and every enhancement, since the shell runs only `script[data-isomer-script]`. */
export interface IsomerAppHtmlOptions {
  css: 'inline';
  heading: boolean;
  enhancements: true;
  theme?: RenderTheme;
}

/** A host's own HTML render for {@link renderAppResult}. It must honor every option it is given. */
export type IsomerAppHtmlRenderer = (
  composition: Composition,
  options: IsomerAppHtmlOptions
) => string | Promise<string>;

/** Options for {@link renderAppResult}. `surface` may be left out only when `TSurface` includes `markdown`, the surface it then defaults to. */
export type IsomerAppRenderOptions<
  TSurface extends IsomerAppSurface = 'markdown',
> = {
  /** Overrides the composition's own `theme` in the HTML. */
  theme?: RenderTheme | undefined;
  /** Whether both renders draw the title and subtitle. Defaults to `true`. */
  heading?: boolean | undefined;
  /** The surface the model reads, as `isomer_render` returns it: `slack`'s Block Kit as JSON. Defaults to `markdown`; only this surface is rendered for the model. */
  surface?: TSurface | undefined;
} & ('markdown' extends TSurface ? unknown : { surface: NoInfer<TSurface> });

/** Options for {@link renderAppResult} when the host renders the HTML. */
export type IsomerAppHostRenderOptions<
  TSurface extends IsomerAppSurface = 'markdown',
> = IsomerAppRenderOptions<TSurface> & {
  /** Renders the HTML in place of the runtime's `html` surface. When it returns a promise, so does {@link renderAppResult}. When it throws or rejects and the runtime has an `html` surface, that surface renders the HTML instead. */
  renderHtml: IsomerAppHtmlRenderer;
  /** Called once with the error when `renderHtml` fails and the runtime's `html` surface renders the HTML instead. */
  onRenderHtmlError?: ((error: unknown) => void) | undefined;
};

/** The options {@link renderAppResult} renders the shell's HTML with. */
export const appHtmlOptions = (
  heading: boolean,
  theme?: RenderTheme
): IsomerAppHtmlOptions => ({
  ...(theme === undefined ? {} : { theme }),
  css: 'inline',
  heading,
  enhancements: true,
});

// The surface the model reads, as `isomer_render` answers with it.
const modelResult = (
  surfaces: Partial<IsomerToolsRuntime['surfaces']>,
  surface: IsomerAppSurface,
  composition: Composition,
  heading: boolean
): IsomerToolResult =>
  surface === 'slack'
    ? jsonResult(surfaces.slack!.render(composition, { heading }))
    : textResult(surfaces[surface]!.render(composition, { heading }));

const withHtml = (
  result: IsomerToolResult,
  html: string
): IsomerToolResult => ({
  ...result,
  _meta: { [ISOMER_APP_HTML_META_KEY]: html },
});

/** {@link appResult} for `composition`: the runtime's render of `surface` (Markdown by default) for the model, and the runtime's HTML render or the host's `renderHtml` for the shell. The HTML inlines its CSS and runs every enhancement the packs declare. */
export function renderAppResult(
  runtime: IsomerAppRuntime,
  composition: Composition,
  options?: IsomerAppRenderOptions & { renderHtml?: undefined }
): IsomerToolResult;
export function renderAppResult<TSurface extends IsomerAppSurface = 'markdown'>(
  runtime: IsomerAppRuntime<NoInfer<TSurface>>,
  composition: Composition,
  options: IsomerAppRenderOptions<TSurface> & { renderHtml?: undefined }
): IsomerToolResult;
export function renderAppResult<TSurface extends IsomerAppSurface = 'markdown'>(
  runtime: IsomerAppMarkdownRuntime<NoInfer<TSurface>>,
  composition: Composition,
  options: IsomerAppHostRenderOptions<TSurface> & {
    renderHtml: (
      composition: Composition,
      options: IsomerAppHtmlOptions
    ) => string;
  }
): IsomerToolResult;
export function renderAppResult<TSurface extends IsomerAppSurface = 'markdown'>(
  runtime: IsomerAppMarkdownRuntime<NoInfer<TSurface>>,
  composition: Composition,
  options: IsomerAppHostRenderOptions<TSurface> & {
    renderHtml: (
      composition: Composition,
      options: IsomerAppHtmlOptions
    ) => Promise<string>;
  }
): Promise<IsomerToolResult>;
export function renderAppResult<TSurface extends IsomerAppSurface = 'markdown'>(
  runtime: IsomerAppMarkdownRuntime<NoInfer<TSurface>>,
  composition: Composition,
  options: IsomerAppHostRenderOptions<TSurface>
): IsomerToolResult | Promise<IsomerToolResult>;
export function renderAppResult(
  runtime: { surfaces: Partial<IsomerToolsRuntime['surfaces']> },
  composition: Composition,
  {
    theme,
    heading = true,
    surface = 'markdown',
    renderHtml,
    onRenderHtmlError,
  }: IsomerAppRenderOptions<IsomerAppSurface> & {
    renderHtml?: IsomerAppHtmlRenderer | undefined;
    onRenderHtmlError?: ((error: unknown) => void) | undefined;
  } = {}
): IsomerToolResult | Promise<IsomerToolResult> {
  const model = modelResult(runtime.surfaces, surface, composition, heading);
  const options = appHtmlOptions(heading, theme);
  const { html: htmlSurface } = runtime.surfaces;
  if (renderHtml === undefined) {
    return withHtml(model, htmlSurface!.render(composition, options).html);
  }
  const fallBack = (error: unknown): string => {
    if (htmlSurface === undefined) {
      throw error;
    }
    onRenderHtmlError?.(error);
    return htmlSurface.render(composition, options).html;
  };
  let html: string | Promise<string>;
  try {
    html = renderHtml(composition, options);
  } catch (error) {
    html = fallBack(error);
  }
  return typeof html === 'string'
    ? withHtml(model, html)
    : html.then(
        (rendered) => withHtml(model, rendered),
        (error: unknown) => withHtml(model, fallBack(error))
      );
}
