# URL trust

URLs are the composition's only interactivity and media-loading channel, so every URL-bearing field goes through one policy — and through it twice.

## The policy

| Field kind               | Accepts                                               |
| ------------------------ | ----------------------------------------------------- |
| Navigation (`href`-like) | `https:`, `http:`, `mailto:`, and relative paths      |
| Asset (`src`-like)       | `https:`, `http:`, relative paths, and `data:image/*` |

Relative paths are allowed because registered views link into the host's own apps with them, and because deployment-internal assets — a service behind the host's network boundary — are legitimate sources a host resolves or uploads itself. `data:image/*` is allowed because embedded chart snapshots are inert in the `src` and `image_url` sinks renderers emit.

Everything else is rejected: non-image `data:` URIs, `blob:`, protocol-relative `//host`, and scheme-obfuscated forms.

## Two layers, for two different failures

**A Zod refinement**, so an agent-composed composition fails validation with a message it can act on. `assetUrl()` and `navigationHref()` build the schemas; `ASSET_URL_MESSAGE` and `NAVIGATION_HREF_MESSAGE` are the copy.

**Render-time sanitization**, so a renderer invoked with a node that never passed the validator still cannot emit an unsafe URL. Declaring the field with one of the two schemas is enough: the [dispatcher](dispatch.md#what-every-render-goes-through) finds each one in a primitive's schema, through `.optional()`, `.default()`, `.catch()` and the other wrappers, arrays, and nested or recursive objects, and puts it through `sanitizeNavigationHref` or `sanitizeAssetUrl` before every render on every surface, ahead of the primitive's own `sanitize` hook. A navigation href that fails is replaced with `BLOCKED_HREF` (`'#'`), an inert same-document link, so the label stays visible without a destination. An asset URL that fails is removed when its field is optional, and drops the node when it is required, including one required in an array item. A node nested deeper than the input budget's 64 levels along those fields, or one that refers back to itself, is dropped, since it cannot be checked all the way down.

Neither layer alone is enough: validation can be skipped by a host that renders a node directly, and sanitization gives an agent nothing to learn from.

## Normalization, and why it exists

The check runs against a normalized string, because two decoders sit between the composition and a rendered sink:

- **Browsers strip ASCII control characters** when parsing URLs — tab, newline, and carriage return anywhere, other controls at the edges — so `jav\tascript:` reaches the DOM as `javascript:`.
- **HTML attributes and Markdown link destinations decode character references**, so `javascript&colon;`, `java&#9;script:`, and `&#47;&#47;host` become `javascript:`, `javascript:`, and `//host`.

Both are undone before the scheme is examined, references first so a decoded tab is stripped too. Every numeric reference is decoded, with or without its trailing `;`, as are the named `&colon;`, `&Tab;`, `&NewLine;`, `&sol;`, `&bsol;`, `&lt;`, and `&gt;`. The check decodes once. A passing URL comes back as authored, trimmed and with control characters stripped, so a consumer that decodes it once sees exactly what was checked; returning a decoded copy would let a second decode turn `javascript&#38;#58;` into `javascript:`. Unencoded `<` or `>` is rejected outright rather than stripped: those must be percent-encoded in a URL, so their presence means the value is malformed or a parser-confusion attempt — an unterminated `<dest` would otherwise read as a relative path.

Protocol-relative forms are rejected including the backslash variants browsers fold into `/`, since `//host` and `\\host` resolve onto a foreign host rather than naming a relative path.

Authored Markdown is parsed as GFM. Its already-decoded destinations are checked without another reference decode; nested labels and HTML blocks receive the same policy. Reference definitions are resolved at each use: links use the navigation policy and images use the asset policy, so a shared definition can remain valid for one and be blocked for the other. GFM resolves a reference against any definition in the printed document, so a definition only the asset policy allows, such as a `data:` image, never reaches print: each image reference to it in its own source becomes an inline image, a link reference to it keeps its label without a link, and only the definition's destination is replaced, with `#`, its label and title kept as written, so a reference from another source reaches `#` at most. No other definition is scoped: one whose URL passes both policies still resolves a reference written in another source printed beside it. Source beyond 16,384 UTF-16 code units, 2,048 syntax delimiters (a backslash escape counts once), or 256 characters of container prefix, as written or once sanitizing has escaped it, degrades to inert text rather than entering the parser. Each source is sanitized alone, so what is printed around it cannot complete its syntax: a fence it leaves open is closed, and `<!---->` sets a source that opens indented apart from a list before it, in `serializeMarkdown` and between the nodes `renderMarkdownEnvelope` joins.

`sanitizeParsedNavigationHref` and `sanitizeParsedAssetUrl` apply the same policies to a destination a Markdown parser has already decoded, without decoding it again, and `exceedsParseBudget` from `@elastic/isomer-sdk/markdown` reports whether source is past the parse budget above. A pack rendering Markdown with a parser of its own uses them in place of copies:

```tsx
import {
  sanitizeParsedAssetUrl,
  sanitizeParsedNavigationHref,
} from '@elastic/isomer-sdk';
import { exceedsParseBudget } from '@elastic/isomer-sdk/markdown';

const urlTransform = (url: string, key: string) =>
  (key === 'src' ? sanitizeParsedAssetUrl : sanitizeParsedNavigationHref)(
    url
  ) ?? '';

const render = (source: string) =>
  exceedsParseBudget(source) ? (
    <pre>{source}</pre>
  ) : (
    <Markdown {...{ urlTransform }}>{source}</Markdown>
  );
```

## Relative links on Slack

The policy accepts a relative path, and React, HTML, and Markdown keep it as a link, but Slack has no page to resolve one against. Without a base, a relative link on Slack prints its label alone and is dropped, with no finding. A host that knows where its paths live passes `baseUrl`, an absolute `http` or `https` URL, to `renderSlackEnvelope`, the runtime's `slack.render` and `slack.renderNode`, or `markdownContentToSlackBlocks`:

```ts
runtime.surfaces.slack.render(composition, {
  baseUrl: 'https://kibana.example/s/team/',
});
```

Each navigation href is checked by the policy first. One that passes and is relative resolves with `new URL(href, baseUrl)`, and the result links only when it stays on the base's origin and passes the policy and Slack's absolute-URL check again. A fragment, `BLOCKED_HREF` included, never resolves, since it names a place in a document Slack does not show, and protocol-relative forms stay rejected. Images do not resolve: Slack draws none inline, and an asset reaches it as an upload. The base is read as `URL` parses it, so a default port or an uppercase host is fine; one that is not an `http` or `https` URL with a DNS or IPv6 host, or that carries credentials, throws an `IsomerError` with the code `INVALID_BASE_URL`.

## Bases for Markdown

Markdown keeps a relative link as written, but some links have no href until a host supplies one: a renderer that names a route in the host's app, rather than a URL, needs to know where the host lives. A host passes `baseUrl` to `renderMarkdownEnvelope`, the dispatcher's `renderMarkdown` and `renderMarkdownContent`, or the runtime's `markdown.render` and `markdown.renderNode`, and it reaches every renderer as `env.baseUrl`:

```ts
runtime.surfaces.markdown.render(composition, {
  baseUrl: 'https://kibana.example/s/team/',
});
```

The SDK resolves nothing on Markdown itself: the renderer builds its link from the base and puts it through `md.link`, which applies the navigation policy. Without a base, a renderer leaves out what it cannot resolve, as before. The base is checked as on Slack, and one that is not an absolute `http` or `https` URL with a DNS or IPv6 host, or that carries credentials, throws `INVALID_BASE_URL`.

## Quotes and spaces on Slack

Slack links an absolute URL only when `URL` prints it as written, so nothing `URL` repairs, such as a backslash or non-ASCII, gets a link. A raw space or `"` after the host, and a raw `'` in the query, are the exception: Slack links them percent-encoded, as `URL` and a browser encode them, so `https://k.example/d?_a=(esql:'FROM')` links as `https://k.example/d?_a=(esql:%27FROM%27)`. A space in the host still prints the label alone, and an image URL is not encoded: `isSlackReachableImageUrl` stays `false` for one holding a raw space. React, HTML, and Markdown keep the URL as authored.

## Using it in a primitive

```ts
import {
  assetUrl,
  NAVIGATION_HREF_RULE,
  navigationHref,
} from '@elastic/isomer-sdk';

schema: z.object({
  type: z.literal('thumbnail'),
  src: assetUrl(),
  href: navigationHref({ max: 2048 })
    .describe(`Where the thumbnail links: ${NAVIGATION_HREF_RULE}.`)
    .optional(),
}),
```

That is both layers. A node whose `src` fails renders nothing, since the image was the whole point of it, and one whose `href` fails renders with `BLOCKED_HREF`, so the thumbnail still shows without a destination. Methods chained after the helper, such as `.describe()`, `.max()` or `.optional()`, keep it recognized.

A refinement's message never reaches the authoring JSON Schema, so each schema describes itself with its rule: `navigationHref()` as `An https, http, or mailto URL, or a relative path.` and `assetUrl()` as `An https, http, or data:image URL, or a relative path.` A field that sets its own description replaces that one, so end it with `NAVIGATION_HREF_RULE` or `ASSET_URL_RULE`, as above. `max` bounds the length.

The search enters only wrappers (`.optional()`, `.nullable()`, `.default()`, `.prefault()`, `.nonoptional()`, `.readonly()`, `.catch()`), arrays and object shapes. A URL field reached any other way, such as through a union (`z.union([navigationHref(), z.literal('')])`), a record, a tuple, an intersection, a pipe or `.transform()`, an object's catchall, or `z.lazy`, is not sanitized for you and still needs a hook that calls `sanitizeNavigationHref` or `sanitizeAssetUrl`. Otherwise, a [`sanitize` hook](primitives.md#sanitize) is needed only for policy beyond these two, such as a URL field with a stricter rule of the pack's own, which then calls `sanitizeNavigationHref` or `sanitizeAssetUrl` itself. A hook runs after the built-in sanitizing, so it sees URL fields that already pass, and it does not run for a node that sanitizing dropped. A string field named like a URL (`href`, `url`, `src`, `link`) declared with neither schema nor a refinement of its own gets a warning from `runPrimitiveInventoryConformance`.

## Next

[Primitives](primitives.md) for where `sanitize` runs · [Composition and validation](composition.md) for how refinements reach an agent
