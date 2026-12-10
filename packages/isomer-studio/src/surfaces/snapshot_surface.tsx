/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { HtmlSurface, styleElements } from './html_surface';

/** The `snapshot` surface's frame, laid out against `stylesheets` and then its own stylesheet, in a sandboxed frame. */
export const SnapshotSurface = ({
  html,
  stylesheet,
  stylesheets = [],
}: {
  html: string;
  stylesheet: string;
  stylesheets?: readonly string[] | undefined;
}) => (
  <HtmlSurface
    html={`${styleElements([...stylesheets, stylesheet])}${html}`}
    title="Snapshot preview"
  />
);
