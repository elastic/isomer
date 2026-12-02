---
type: Playbook
title: Docs-builder
description: Package docs live in docs/<name>/, and docs/docset.yml builds the site from there.
tags: [isomer, workspace, docs]
status: stable
stale_after: 2027-03-18
sources:
  - id: docset
    resource: https://github.com/elastic/isomer/blob/main/docs/docset.yml
    title: Docset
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

Docs live in the root `docs/`, one directory per package (`docs/sdk/`, `docs/runtime/`, `docs/primitives/slides/`, …), with `docs/index.md` as the landing page. Site URLs follow the paths under `docs/`. [AGENTS.md](https://github.com/elastic/isomer/blob/main/AGENTS.md) and [CONTRIBUTING.md](https://github.com/elastic/isomer/blob/main/CONTRIBUTING.md) cover `pnpm docs:dev`.

1. Author pages under the package's directory in `docs/`.
2. Keep a `toc.yml` next to those pages.
3. List the directory from `docs/docset.yml` (`toc: sdk`, `toc: primitives/slides`, and so on).[^docset]
4. Link between pages with relative links. A package README that ships links to the site with an absolute URL; a relative link out of the package is absent from the tarball and fails `pnpm check:pack-contents`.[^pack-contents]
5. CI builds the set with `elastic/docs-builder@main`.[^ci]
6. `docs.yml` keeps publishing GitHub Pages on `main`. `codex-preview.yml` updates the Elastic Internal Docs link index on `main`, which publishes the live Codex site, and deploys a Codex preview for same-repository pull requests. The `codex-preview.yml` and `codex-preview-cleanup.yml` paths are bound to token policies, so do not rename either.[^codex-preview]

The assembler product id is not registered yet; this repo's docs-builder job is an isolated build.

Related: [maintain OKF](/workspace/playbooks/maintain-okf.md), [workspace](/workspace/concepts/workspace.md).

[^docset]: Docset

[^ci]: docs-builder CI job

[^codex-preview]: Elastic Internal Docs preview

[^pack-contents]: Pack contents smoke
