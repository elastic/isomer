---
type: Playbook
title: Docs-builder
description: Package docs stay in packages/*/docs, and the root docset.yml builds them in place. redirects.yml keeps old URLs working.
tags: [isomer, workspace, docs]
status: stable
stale_after: 2027-03-18
sources:
  - id: docset
    resource: https://github.com/elastic/isomer/blob/main/docset.yml
    title: Root docset
  - id: redirects
    resource: https://github.com/elastic/isomer/blob/main/redirects.yml
    title: Moved-page redirects
  - id: dev
    resource: https://github.com/elastic/isomer/blob/main/scripts/docs_dev.js
    title: Local docs serve
  - id: ci
    resource: https://github.com/elastic/isomer/blob/main/.github/workflows/ci.yml
    title: docs-builder CI job
  - id: codex-preview
    resource: https://github.com/elastic/isomer/blob/main/.github/workflows/codex-preview.yml
    title: Elastic Internal Docs preview
  - id: pack-contents
    resource: https://github.com/elastic/isomer/blob/main/scripts/check_pack_contents.js
    title: Pack contents smoke
---

# Steps

Package docs are authored in each package's `docs/` and built there by the docset at the repository root; root `docs/` keeps only the landing page and the OKF map. [AGENTS.md](https://github.com/elastic/isomer/blob/main/AGENTS.md) and [CONTRIBUTING.md](https://github.com/elastic/isomer/blob/main/CONTRIBUTING.md) cover `pnpm docs:dev`.

1. Author pages under the package's `packages/<name>/docs/`.
2. Keep a `toc.yml` next to those pages.
3. List the package from the root `docset.yml` (`toc: packages/isomer-sdk/docs`, and so on).[^docset]
4. Link across packages with a GitHub URL. A relative link to another package is absent from the tarball and fails `pnpm check:pack-contents`.[^pack-contents]
5. When a page moves, is renamed, or is removed, add its old path to `redirects.yml`. Pages that lived under `docs/<alias>/` before the docset moved to the root are listed twice, as `<alias>/<page>` and `docs/<alias>/<page>`: the first is the URL, and `docs-builder diff validate` resolves a deleted file from the new docset root, so it wants the second.[^redirects]
6. CI builds the set with `elastic/docs-builder@main`.[^ci]
7. `docs.yml` keeps publishing GitHub Pages on `main`. `codex-preview.yml` updates the Elastic Internal Docs link index on `main`, which publishes the live Codex site, and deploys a Codex preview for same-repository pull requests. It inlines rather than calls `elastic/docs-actions`' reusable workflow because that workflow only builds when `docs/**` changes. GitHub Pages ignores `redirects.json`, so `docs.yml` writes a page at each old URL with `scripts/write_redirect_pages.js`. The `codex-preview.yml` and `codex-preview-cleanup.yml` paths are bound to token policies, so do not rename either.[^codex-preview]

The assembler product id is not registered yet; this repo's docs-builder job is an isolated build.

Related: [maintain OKF](/workspace/playbooks/maintain-okf.md), [workspace](/workspace/concepts/workspace.md).

[^docset]: Root docset

[^redirects]: Moved-page redirects

[^ci]: docs-builder CI job

[^codex-preview]: Elastic Internal Docs preview

[^pack-contents]: Pack contents smoke
