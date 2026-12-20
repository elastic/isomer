/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRoot } from 'react-dom/client';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import type {} from 'monaco-editor/editor';

import type { LoadedStudioConfig, StudioConfig } from '../config';
import { appProblems } from '../model/app_problems';
import { errorMessage } from '../model/error_message';
import { featuredProblems, runtimePrimitiveTypes } from '../model/featured';
import { imagesProblem } from '../model/images';
import { applyPresets, presetProblems } from '../model/presets';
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

/** A host, or what builds one from the config once its presets are merged in. */
type StudioHostSource =
  StudioHost | ((config: LoadedStudioConfig) => StudioHost);

const WORKERS: Readonly<Record<string, string>> = {
  typescript: 'ts.worker',
  javascript: 'ts.worker',
  json: 'json.worker',
};

/** `path` against the page's `<base href>`, which the CLI sets from `--base`. */
export const assetUrl = (path: string): string =>
  new URL(path, document.baseURI).href;

export interface MountedStudio {
  /**
   * Re-renders with a new config, keeping the route and every view's state. A config whose presets do not merge
   * keeps the previous config, and one with invalid apps the previous apps, and shows why; invalid `featured`
   * entries are reported and skipped.
   */
  update: (config: StudioConfig, host: StudioHostSource) => void;
}

export const mountStudio = (
  config: StudioConfig,
  host: StudioHostSource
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
  let current: LoadedStudioConfig | undefined;
  const update = (next: StudioConfig, source: StudioHostSource) => {
    const problems = presetProblems(next);
    if (!problems.length) {
      try {
        current = applyPresets(next, (options) =>
          createIsomerRuntime<unknown, StyledRenderContext>(options)
        );
      } catch (error) {
        if (!current) {
          throw error;
        }
        problems.push(errorMessage(error));
      }
    }
    if (!current) {
      throw new Error(problems.join('\n'));
    }
    const loaded = current;
    const { transformJsx, rasterizePng, renderPdf, postSlack } =
      typeof source === 'function' ? source(loaded) : source;
    const appIssues = appProblems(loaded.apps);
    if (!appIssues.length) {
      ({ apps } = loaded);
    }
    problems.push(
      ...appIssues,
      ...featuredProblems(
        loaded.featured,
        runtimePrimitiveTypes(loaded.runtime)
      ),
      ...stylesheetFilesProblems(loaded.stylesheetFiles)
    );
    const images = imagesProblem(loaded);
    if (images) {
      problems.push(images);
    }
    root.render(
      <IsomerStudio
        {...withSnapshotFrame(loaded)}
        {...{ apps, transformJsx, rasterizePng, renderPdf, postSlack }}
        configProblems={problems}
      />
    );
  };
  update(config, host);
  return { update };
};
