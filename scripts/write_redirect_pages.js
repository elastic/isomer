/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// GitHub Pages ignores docs-builder's redirects.json, so write a page at each
// old URL that sends the reader to the new one.
//
//   node scripts/write_redirect_pages.js <site-dir> [path-prefix]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [siteArg, prefixArg = ''] = process.argv.slice(2);

if (!siteArg) {
  console.error(
    'Usage: node scripts/write_redirect_pages.js <site-dir> [path-prefix]'
  );
  process.exit(1);
}

const site = resolve(siteArg);
const prefix = prefixArg ? `/${prefixArg.replace(/^\/+|\/+$/g, '')}` : '';
const redirects = JSON.parse(
  readFileSync(join(site, 'redirects.json'), 'utf8')
);

const escape = (value) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

let written = 0;
for (const [from, to] of Object.entries(redirects)) {
  if (prefix && from !== prefix && !from.startsWith(`${prefix}/`)) {
    throw new Error(`Redirect ${from} is outside the path prefix ${prefix}.`);
  }
  const dir = join(site, from.slice(prefix.length));
  const file = join(dir, 'index.html');
  if (existsSync(file)) {
    throw new Error(`Redirect ${from} would overwrite ${file}.`);
  }
  const target = escape(to);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    file,
    `<!doctype html>\n<meta charset="utf-8">\n<link rel="canonical" href="${target}">\n` +
      `<meta http-equiv="refresh" content="0; url=${target}">\n` +
      `<a href="${target}">This page has moved.</a>\n`
  );
  written += 1;
}

console.log(`Wrote ${written} redirect pages to ${site}.`);
