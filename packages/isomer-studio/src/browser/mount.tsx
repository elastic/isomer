/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import type {} from 'monaco-editor/esm/vs/editor/editor.api';

import type { StudioConfig } from '../config';
import { appProblems } from '../model/app_problems';
import { featuredProblems, runtimePrimitiveTypes } from '../model/featured';
import { imagesProblem } from '../model/images';
import { withSnapshotFrame } from '../model/snapshot_frame';
import { stylesheetFilesProblems } from '../model/stylesheet_files';
import { IsomerStudio } from '../studio';
import type {
  JsxTransform,
  PostSlack,
  RasterizePng,
  RenderPdf,
} from '../types';

export { studioConfigExport } from '../model/config_export';

/** What the CLI's mode supplies: `dev` asks its server, a static build works in the browser alone. */
export interface StudioHost {
  transformJsx?: JsxTransform | undefined;
  rasterizePng?: RasterizePng | undefined;
  renderPdf?: RenderPdf | undefined;
  postSlack?: PostSlack | undefined;
}

const WORKERS: Readonly<Record<string, string>> = {
  typescript: 'ts.worker',
  javascript: 'ts.worker',
  json: 'json.worker',
};

/** `path` against the page's `<base href>`, which the CLI sets from `--base`. */
export const assetUrl = (path: string): string =>
  new URL(path, document.baseURI).href;

export interface MountedStudio {
  /** Re-renders with a new config, keeping the route and every view's state. A config with invalid apps keeps the previous apps and shows why; invalid `featured` entries are reported and skipped. */
  update: (config: StudioConfig, host: StudioHost) => void;
}

export const mountStudio = (
  config: StudioConfig,
  host: StudioHost
): MountedStudio => {
  window.MonacoEnvironment = {
    getWorker: (_id, label) =>
      new Worker(assetUrl(`assets/${WORKERS[label] ?? 'editor.worker'}.js`), {
        type: 'module',
      }),
  };
  const container = document.getElementById('root');
  if (!container) {
    throw new Error('The Studio page has no #root element.');
  }
  const root = createRoot(container);
  let apps: StudioConfig['apps'];
  const update = (
    next: StudioConfig,
    { transformJsx, rasterizePng, renderPdf, postSlack }: StudioHost
  ) => {
    const problems = appProblems(next.apps);
    if (!problems.length) {
      ({ apps } = next);
    }
    problems.push(
      ...featuredProblems(next.featured, runtimePrimitiveTypes(next.runtime))
    );
    problems.push(...stylesheetFilesProblems(next.stylesheetFiles));
    const images = imagesProblem(next);
    if (images) {
      problems.push(images);
    }
    root.render(
      <IsomerStudio
        {...withSnapshotFrame(next)}
        {...{ apps, transformJsx, rasterizePng, renderPdf, postSlack }}
        configProblems={problems}
      />
    );
  };
  update(config, host);
  return { update };
};
