---
navigation_title: Agent tools
description: Turns any Isomer runtime into transport-neutral agent tools, resources, and a prompt.
---

# Agent tools

`@elastic/isomer-agent-tools` turns any Isomer runtime into agent tools: read the authoring guide, look up the primitives it indexes, validate a composition, render it, and, when the runtime registers views, list them and request one. Beside them it offers the guide and the composition JSON Schema as resources, and a `compose` prompt. Everything is plain data with a Zod schema, so the host brings the transport: an [MCP](https://modelcontextprotocol.io) server, the [AI SDK](https://ai-sdk.dev), or its own agent framework. The package depends on the SDK alone, and never on `@modelcontextprotocol/sdk`.

It is not published to npm yet; it lives in this repository until its API settles. `react` and `zod` are peers, because the SDK entries it loads need them; a pack's runtime brings both already.

```ts
import {
  createIsomerPrompts,
  createIsomerResources,
  createIsomerTools,
} from '@elastic/isomer-agent-tools';

const tools = createIsomerTools({ runtime });
const resources = createIsomerResources({ runtime });
const prompts = createIsomerPrompts({ runtime });
```

| Export | Shape |
| --- | --- |
| `createIsomerTools(options)` | `IsomerTool[]`: `name`, `title`, `description`, a Zod `inputSchema`, an optional `_meta` to register with the tool, and `handler`, which receives what `inputSchema` parsed and resolves to `{ content, isError?, _meta? }`. It never rejects: a failure resolves with its message and `isError: true`. Each content block is text, a base64 image, or an embedded resource with a base64 `blob`, the same shape as an MCP `CallToolResult`. Throws an `IsomerError` with code `DUPLICATE_FORMAT` when a host format is named `text`, `markdown`, `html`, or `slack` |
| `createIsomerResources(options)` | `IsomerResource[]`: the guide as `ISOMER_AUTHORING_GUIDE_URI` (`isomer://authoring-guide`, `text/markdown`) and the whole composition JSON Schema as `ISOMER_COMPOSITION_SCHEMA_URI` (`isomer://composition-schema`, `application/json`), each with a live `read()` |
| `createIsomerPrompts(options)` | `IsomerPrompt[]`: `ISOMER_COMPOSE_PROMPT` (`compose`), whose `build({ request? })` returns the guide followed by the request. A host without prompts uses it as a system or user message |
| `buildIsomerAuthoringGuide(options)`, `buildPrimitiveDescriptions({ runtime, types })` | The text `isomer_authoring_guide` and `isomer_describe_primitives` return |
| `textResult`, `jsonResult`, `imageResult` | Build results in the tools' shape, for a host's own tools. `imageResult(bytes, mimeType?)` defaults to `image/png`. `jsonResult` prints `null` for a value JSON cannot hold, and returns a value `JSON.stringify` throws on, such as a cycle or a `BigInt`, as a failed result with its message |
| `ISOMER_TOOL_NAMES` | The six tool names below |
| `createIsomerViewTools(options)`, `isomerViewToolName(id)` | `IsomerTool[]` with one tool per registered view, and the name each gets; see [One tool per view](#one-tool-per-view) |
| `createIsomerAppResource(options?)`, `isomerAppToolMeta(uri?)`, `renderAppResult(runtime, composition, options?)`, `appResult(markdown, html)`, `appErrorResult(message)`, `appErrorHtml(message)` | Serve a host's own tools as [MCP Apps](#mcp-apps): the model reads a text surface, Markdown by default, while the user sees the HTML |

`runtime` is declared structurally, as `IsomerToolsRuntime`, so only this package's tests import `@elastic/isomer-runtime`. Pass a real `IsomerRuntime`, which satisfies it.

## The tools

| Tool | Input | Returns |
| --- | --- | --- |
| `isomer_authoring_guide` | none | The guide, rules, registered views, and an index of the primitives, one line each under the packs' groups |
| `isomer_describe_primitives` | `types` (1–12, each 1–200 characters) | Each type's full catalog entry, with its example, then the JSON Schema `$defs` those types reach. `bodyNode` is a stub meaning any primitive. An unknown type is an error, as JSON with `unknown` and `known` |
| `isomer_validate` | `composition` | `{ valid, errors, warnings }` as JSON. An invalid composition is a normal answer, not a failed call |
| `isomer_render` | `composition`, `format`, `theme?` | Text, Markdown, HTML with its CSS inline, Slack Block Kit as JSON, or any format the host registers in `formats`. `theme` overrides the composition's own in HTML and reaches each host format's `render`. An invalid composition returns its errors with `isError: true` |
| `isomer_list_views` | none | The registered views, with the questions each answers and its input schema, but not their [examples](../runtime/view-registry.md#examples), which are fixtures for reviewers rather than inputs an agent can count on |
| `isomer_request_view` | `id` (1–200 characters), `input?` | `{ composition, valid, errors, warnings }` as JSON; a built composition that fails validation is a normal answer. `composition` is left out when the input budget refuses the built composition. Input that fails the input budget or the view's schema, or a `CompositionValidationError` the view throws, returns `{ error, errors }` with `isError: true`. Any other failure returns its message with `isError: true`. With the `app` option, each answer also carries the view's HTML for the [MCP App](#requested-views-as-mcp-apps) shell |

The two view tools are offered only when the runtime lists a view when the tools are created. To offer each view as its own tool instead, or as well, see [One tool per view](#one-tool-per-view).

The `composition` input is a loose object: the node union is recursive and too large for a tool schema, so its description sends the model to the guide and the primitive lookup first, and `isomer_validate` enforces shape.

The tools check a composition once with the SDK's `checkComposition` from `@elastic/isomer-sdk/author`, passing the `frame`, and print what it returns: each of `errors` is a `formatValidationError` string, `<path> (in <type>) <message>`, naming the primitive the model should look up to repair it, and a frame rule's error has an empty path. A host that wants the structured `ValidationError` values calls `checkComposition` itself.

The guide indexes the catalog rather than inlining it, so it stays small as packs grow. JSON Schema is printed compact, without indentation. A host that wants the whole schema reads the `isomer://composition-schema` resource, which is large (about 59 KB for the slides pack), so its description sends a model to the index and `isomer_describe_primitives` instead.

Tests hold the slides pack's `tools/list`, with and without views in app mode, the guide, and each one-type describe under byte ceilings, so a change that grows what an agent reads shows up in review.

## One tool per view

An agent searching or scanning a tool list for its question finds a tool named and described in that question's words, where a generic `isomer_request_view` never ranks. `createIsomerViewTools` offers each view the registry lists, when the tools are created, as its own tool:

```ts
import { createIsomerTools, createIsomerViewTools } from '@elastic/isomer-agent-tools';

const tools = [...createIsomerViewTools({ runtime, hostContext }), ...createIsomerTools({ runtime, hostContext })];
```

| Field | From the view |
| --- | --- |
| `name` | `isomerViewToolName(id)`: each run of characters outside `[A-Za-z0-9_-]` becomes `_`, cut to 64 characters, so `security.triage-open-alerts` is `security_triage-open-alerts`. Map over the tools to rename or namespace them |
| `title` | `title` |
| `description` | `description`, then `Answers questions like` and each of `answers` |
| `inputSchema` | Lists the view's projected `inputSchema`, with its field descriptions, defaults, and required fields, plus an optional `format`. Parsing it checks `format` alone; the rest reaches `viewRegistry.request` as given, which applies the input budget and then the view's own schema and defaults. A view with no schema, or one that is not an object, lists any record |

`format` is one of the formats `isomer_render` offers, the host's included, and defaults to `markdown`. The handler requests the view with the rest of the input and `hostContext`, checks the composition with `frame` as `isomer_render` does, and renders it with `heading`. Input the view refuses returns `{ error, errors }` with `isError: true`, as `isomer_request_view` does; a built composition that fails validation returns `{ valid: false, errors }` with `isError: true`, as `isomer_render` does; any other failure returns its message with `isError: true`.

It takes `runtime`, `frame`, `formats`, `heading`, and `hostContext` (`IsomerViewToolsOptions`) on the same terms as `createIsomerTools`. It throws an `IsomerError` with code `DUPLICATE_FORMAT` when a host format takes a runtime format's name, `DUPLICATE_VIEW` when a view derives the same tool name as another view or as one of `ISOMER_TOOL_NAMES`, and `VIEW_INPUT_INVALID` when a view's input declares `format`.

## Options

| Option | Effect |
| --- | --- |
| `runtime` | The runtime whose catalog, validation, surfaces, and views the tools use |
| `guide` | Prose the guide opens with. Defaults to a short generic guide |
| `rules` | Bullets under the guide's `## Rules`, each collapsed to one line |
| `examples` | Host compositions under the guide's `## Examples`, trimmed to the profile's budget: one, or none under `'registered-view-router'` |
| `profile` | The authoring profile. Defaults to `'compose-from-primitives'` |
| `frame` | A body rule the runtime does not enforce on every surface. Any SDK `Frame` fits; its `validateBody`, such as the slides pack's one-frame rule, runs on every validation and render |
| `formats` | Formats `isomer_render` offers after the runtime's, by name. Each is an `IsomerToolsFormat`, `{ mimeType, render(composition, { theme }) }`; see [Host formats](#host-formats) |
| `heading` | Whether `isomer_render` draws the title and subtitle. Defaults to `true`; pass `false` when the body draws its own, as a slide does. Host formats do not receive it |
| `hostContext` | Passed to `viewRegistry.request`. Required when the runtime's host context does not accept `undefined`; build the tools per caller when it differs between callers |
| `app` | `true`, or `{ uri?, renderHtml?, onRenderHtmlError? }`, answers `isomer_request_view` as an [MCP App](#requested-views-as-mcp-apps) when the runtime has an `html` surface or `renderHtml` is given. Defaults to `false`. Set it only for a client that draws MCP Apps; see [Stateless servers](#stateless-servers) |

`createIsomerResources` and `createIsomerPrompts` take `runtime`, `guide`, `rules`, `examples`, and `profile` (`IsomerGuideOptions`).

## Host formats

The runtime renders `text`, `markdown`, `html`, and `slack` itself; a runtime without `html`, such as `createCoreIsomerRuntime`'s, is not offered `html`. Anything else, such as a PNG, an SVG, or a PDF, is a format the host renders from the runtime's `snapshot` surface, so the tools take each as a renderer rather than a flag. A rasterizer that writes several formats registers one entry per format:

```ts
const takumi = createTakumiImageBackend({ fonts });
const { snapshot } = runtime.surfaces;

const tools = createIsomerTools({
  runtime,
  formats: {
    png: { mimeType: 'image/png', render: (composition, options) => takumi.png(snapshot.render(composition, options)) },
    svg: { mimeType: 'image/svg+xml', render: (composition, options) => takumi.svg(snapshot.render(composition, options)) },
    pdf: {
      mimeType: 'application/pdf',
      render: (composition, options) => takumi.pdf(snapshot.renderPages([composition], options)),
    },
  },
});
```

How a format answers follows its `mimeType`. An `image/*` type answers as an image block, a string `render` result UTF-8 encoded first, so an SVG reaches a client that displays images. Any other type answers as a text block when `render` resolves to a string, and otherwise as an embedded resource, `{ type: 'resource', resource: { uri, mimeType, blob } }`, whose `uri` is `isomer://render/<format>`. A `render` that rejects is a failed call with its message.

## Adapters

An adapter maps the three lists onto a transport. On an MCP `McpServer`:

```ts
const registered: Record<string, RegisteredTool> = {};
for (const tool of tools) {
  const { name, title, description, inputSchema, _meta } = tool;
  if (Object.keys(inputSchema.shape).length === 0) {
    registered[name] = server.registerTool(name, { title, description, _meta }, () => tool.handler(inputSchema.parse({})));
  } else {
    registered[name] = server.registerTool(name, { title, description, inputSchema, _meta }, (input) => tool.handler(input));
  }
}
for (const resource of resources) {
  const { name, uri, title, description, mimeType } = resource;
  server.registerResource(name, uri, { title, description, mimeType }, ({ href }) => ({
    contents: [{ uri: href, mimeType, text: resource.read() }],
  }));
}
for (const prompt of prompts) {
  const { name, title, description, argsSchema } = prompt;
  server.registerPrompt(name, { title, description, argsSchema: argsSchema.shape }, (args) => ({
    messages: [{ role: 'user', content: { type: 'text', text: prompt.build(argsSchema.parse(args)) } }],
  }));
}
```

The MCP SDK rejects a call that omits `arguments` against any `inputSchema`, even one with no keys, so a tool whose schema has no keys is registered without one.

With the AI SDK, each tool becomes a `tool()`:

```ts
import { tool } from 'ai';

const aiTools = Object.fromEntries(
  tools.map(({ name, description, inputSchema, handler }) => [
    name,
    tool({ description, inputSchema, execute: (input) => handler(input) }),
  ])
);
```

## MCP Apps

[MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) let a tool's result show as an HTML view in the client while the model reads only its text. The model reads a text surface, Markdown by default, and the user sees the `html` surface, with its charts and enhancements, which never enters the context.

The package provides a shell page and the declarations around it; the host's own tool decides which composition to show. Register the shell once, and link each tool that shows a view to it:

```ts
import {
  appErrorResult,
  createIsomerAppResource,
  isomerAppToolMeta,
  renderAppResult,
} from '@elastic/isomer-agent-tools';

const app = createIsomerAppResource();
server.registerResource(app.name, app.uri, { title: app.title, description: app.description, mimeType: app.mimeType }, () => ({
  contents: [{ uri: app.uri, mimeType: app.mimeType, text: app.read(), _meta: app._meta }],
}));

server.registerTool(
  'show_alerts',
  { title: 'Show alerts', description: 'Shows the open alerts.', inputSchema, _meta: isomerAppToolMeta() },
  async (input) => {
    try {
      const { composition } = await runtime.viewRegistry.request('alerts', hostContext, input);
      return renderAppResult(runtime, composition);
    } catch (error) {
      return appErrorResult(error instanceof Error ? error.message : String(error));
    }
  }
);
```

Return `appErrorResult` for any failure of a tool linked to the shell: the client opens the view even when the tool fails, and a result with no HTML leaves it empty.

| Export | Shape |
| --- | --- |
| `createIsomerAppResource({ uri?, prefersBorder? })` | An `IsomerResource` at `ISOMER_APP_URI` (`ui://isomer/view`) with the MIME type `ISOMER_APP_MIME_TYPE` (`text/html;profile=mcp-app`), whose `read()` returns the shell page. Its `_meta`, `{ ui: { prefersBorder, permissions: { clipboardWrite: {} } } }`, belongs on the `resources/read` contents. `prefersBorder` defaults to `false`, since a render draws its own frame; `clipboardWrite` lets an enhancement such as a Copy button write to the clipboard |
| `isomerAppToolMeta(uri?)` | A tool's `_meta`: `{ ui: { resourceUri }, 'ui/resourceUri': resourceUri }`, the nested key and the flat one older clients read |
| `renderAppResult(runtime, composition, { theme?, heading?, surface?, renderHtml?, onRenderHtmlError? })` | The runtime's render of `surface`, Markdown by default, as `content`, and the HTML under `_meta['isomer/html']`; see [Another surface for the model](#another-surface-for-the-model). The HTML inlines its CSS and turns on every enhancement the packs declare (`enhancements: true`). Needs a runtime with an `html` surface unless `renderHtml` is given; see [A host's own HTML render](#a-hosts-own-html-render). An invalid composition answers `{ error, errors }` as JSON with `isError: true`, and the shell shows the first finding |
| `appResult(markdown, html)` | `{ content: [{ type: 'text', text: markdown }], _meta: { 'isomer/html': html } }`. The HTML goes in `_meta` under `ISOMER_APP_HTML_META_KEY`, never in `structuredContent`, which some clients pass to the model |
| `appErrorResult(message)` | `{ content: [{ type: 'text', text: message }], isError: true, _meta: { 'isomer/html': appErrorHtml(message) } }` |
| `appErrorHtml(message)` | The notice `appErrorResult` shows: `message` as escaped text in a `<p role="alert">` |
| `buildIsomerAppShell()` | The shell page itself, for a host that serves it another way |
| `IsomerAppRuntime`, `IsomerAppHostRenderRuntime` | The runtime `renderAppResult` takes: the model's surface and `html`, or, with `renderHtml`, the model's surface and an optional `html` to fall back to |
| `IsomerAppSurface`, `IsomerAppRenderOptions`, `IsomerAppHostRenderOptions`, `IsomerAppHostHtml` | `'markdown' \| 'text' \| 'slack'`; `renderAppResult`'s options; those options with `renderHtml`; and `{ renderHtml, onRenderHtmlError? }` alone, which `app` also takes |
| `IsomerAppHtmlOptions`, `IsomerAppHtmlRenderer`, `IsomerAppResourceOptions` | What `renderHtml` receives; its type; `createIsomerAppResource`'s options |

The shell sends `ui/initialize` and `ui/notifications/initialized`, follows the host's `theme` as the page's `color-scheme`, answers `ping` and `ui/resource-teardown`, and reports its size with `ui/notifications/size-changed` from a `ResizeObserver`. On `ui/notifications/tool-result` it mounts the HTML under the result's `_meta`, recreating the render's own `<script>` so its enhancements run, as the SDK's `mountHtml` does. A click on an `http:`, `https:`, or `mailto:` link sends `ui/open-link` rather than navigating the view's frame away. It ignores any message whose source is not its parent window, and a result with no HTML empties the view.

A client without the `io.modelcontextprotocol/ui` extension treats a linked tool as a standard tool ([Resource Discovery](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx#resource-discovery)), so it reads a `renderAppResult()` answer as plain text. A server that keeps a session links a tool only when the client declares that extension with that MIME type, as the spec's [Server Behavior](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx#server-behavior) recommends; a server without one links it always, as in [Stateless servers](#stateless-servers). The shell needs no network access, so the resource declares no CSP domains, and the HTML it mounts is what the runtime rendered, sanitized as on every surface.

### Another surface for the model

A tool whose caller picks the format passes `surface: 'markdown' | 'text' | 'slack'` to choose what the model reads; the shell still shows the HTML. `renderAppResult` renders only that surface for the model, with the same `heading` as the HTML, and returns it as `isomer_render` does: `slack`'s Block Kit as indented JSON. It defaults to `markdown`, and the runtime needs only the surface named.

```ts
return renderAppResult(runtime, composition, { surface: input.surface });
```

### A host's own HTML render

A host that renders HTML itself, such as one that draws charts on the server or in another process, passes that render as `renderHtml` rather than calling `appResult` and repeating the options. `renderAppResult` still renders the model's surface with the runtime, and calls `renderHtml(composition, options)` with the `IsomerAppHtmlOptions` the shell needs: `{ css: 'inline', heading, enhancements: true, theme? }`. The runtime then needs only that surface, `markdown` unless `surface` names another.

```ts
import type { IsomerAppHtmlRenderer } from '@elastic/isomer-agent-tools';

const renderHtml: IsomerAppHtmlRenderer = (composition, options) => drawing.drawHtml(composition, options);

return await renderAppResult(runtime, composition, { renderHtml });
```

The renderer must honor `css: 'inline'` and `enhancements: true`: the sandboxed view loads no external stylesheet, and the shell runs only the render's `script[data-isomer-script]`, so without them the view is unstyled and its table sorting and Copy buttons do nothing. When `renderHtml` returns a promise, `renderAppResult` returns one; when it returns a string, or is left out, the result is synchronous. An invalid composition answers synchronously without calling `renderHtml`, so `await` the result.

When `renderHtml` throws, or the promise it returns rejects, and the runtime has an `html` surface, `renderAppResult` renders the HTML with that surface and the same options instead, so the user still sees the view. It calls `onRenderHtmlError(error)` once, if given, so the host can log the failure; the result carries no trace of it. A runtime without an `html` surface has nothing to fall back to, so `renderAppResult` throws or rejects with the error, and the host answers with `appErrorResult`.

### Requested views as MCP Apps

A host that only uses `createIsomerTools` passes `app: true` to show each requested view, as long as the runtime has an `html` surface. The tool then declares `_meta: isomerAppToolMeta(uri)`, and its description says the user sees the view. The model's answer does not change: it still reads `{ composition, valid, errors, warnings }`, so it can edit the view and render it again. Each result adds the HTML under `_meta['isomer/html']`:

- A valid view: the `html` surface's render, with its CSS inline, the `heading` option, and every enhancement the packs declare. Pass `renderHtml` and `onRenderHtmlError` in `app` to render it as [`renderAppResult` does](#a-hosts-own-html-render), falling back to the `html` surface; with `renderHtml`, a runtime without one shows the view too, and a short notice with the error when `renderHtml` fails.
- A built composition that fails validation, or one the input budget refuses: a short notice with the first finding.
- A refused input, a view that throws, or an unknown id: a short notice with the first line of the error.

The notice is escaped text in a `<p role="alert">`. Pass `{ uri }` when the shell is registered at a URI other than `ISOMER_APP_URI`.

`_meta` is fixed when the tools are created, but the client declares its capabilities only after it connects, and an MCP `McpServer` cannot register a tool or resource once connected. So register the plain tools and the shell before connecting, as in [Adapters](#adapters), keeping what `registerTool` returns by name. Once the client has initialized, switch the tool over if it supports MCP Apps, rebuilding it from the same options the plain tools took (`toolOptions`) so `hostContext`, `frame`, and `heading` carry over:

```ts
const supportsApps = (capabilities?: { extensions?: Record<string, { mimeTypes?: string[] }> }) =>
  capabilities?.extensions?.['io.modelcontextprotocol/ui']?.mimeTypes?.includes(ISOMER_APP_MIME_TYPE) ?? false;

server.server.oninitialized = () => {
  if (!supportsApps(server.server.getClientCapabilities())) {
    return;
  }
  const appTool = createIsomerTools({ ...toolOptions, app: true }).find(({ name }) => name === ISOMER_TOOL_NAMES.requestView);
  if (appTool !== undefined) {
    registered[appTool.name]?.update({
      description: appTool.description,
      _meta: appTool._meta,
      callback: (input) => appTool.handler(input),
    });
  }
};
await server.connect(transport);
```

Register the shell resource with `createIsomerAppResource()` before connecting too. `McpServer` serves one client, so a server for many clients builds one per connection.

### Stateless servers

The switch above needs a session: the server remembers what the client declared at `initialize`. A stateless server, such as Streamable HTTP with no session ID, builds a new `McpServer` for every request, so a `tools/call` never sees that declaration. Serverless and edge hosts usually work this way.

Such a server registers the shell and its own tools as in [MCP Apps](#mcp-apps), on every request, since `resources/read` arrives as a request of its own, then connects the request's transport.

That is safe for any client. One without MCP Apps treats the tool as a standard tool and never reads the shell ([Resource Discovery](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx#resource-discovery)), and its model reads the result's `content`, which is the view's text either way; the HTML sits in `_meta`, which MCP reserves for metadata rather than content. The ext-apps [example servers](https://github.com/modelcontextprotocol/ext-apps/blob/26ea01ca58813901c7af92a801b7752ca4ef8537/examples/basic-server-vanillajs/server.ts) work the same way: stateless, with every tool linked to its view.

`app: true` on `createIsomerTools` is not the same. `isomer_request_view` still answers with the composition and its validation result as JSON, not a render, and its description tells the model the user already sees the view, so it renders with `isomer_render` only for another format. A client without MCP Apps then shows the user nothing unless the model renders anyway. A stateless server sets `app: true` only for requests from a client it knows draws MCP Apps, from a `User-Agent` or its own configuration, and leaves it off otherwise.

Either way, the cost is the HTML on the wire: every linked result carries its render, CSS inline, which runs to tens of kilobytes, whether or not the client draws it. A host that knows a client cannot draw it can leave the link and the HTML off for that request.

## Model output is untrusted

Every composition a tool receives came from a model. The runtime's `validate` and `viewRegistry.request` apply the SDK's input budget, `checkInputBudget`, before anything else reads a composition or a view's `input`: by default it must nest at most 64 objects and arrays deep, hold at most 20,000 values, hold at most 1,000,000 characters across object keys and leaves, contain no cycle, and be plain data. The runtime's `inputBudget` option changes the limits. A refusal is one finding with an empty path and the code `INPUT_OVER_BUDGET` or `INPUT_NOT_PLAIN_DATA`, which `checkComposition` keeps in its `errors`: `isomer_validate` answers `valid: false`, `isomer_render` fails with the same errors, and `isomer_request_view` fails with `{ error, errors }` before the view sees the input. `isomer_render` validates before rendering and renders the copy `validate` checked, never the raw input, and the runtime's own formats validate that copy again as every surface does; URL fields go through the SDK's sanitizers on every surface. The tools read and write nothing beyond what the runtime and the host's formats and view builders do, so authorization stays with the host: decide what `hostContext` a caller gets and which views are registered before building the tools.
