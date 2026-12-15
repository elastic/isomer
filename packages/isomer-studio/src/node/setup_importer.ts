/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { devViteConfig } from './dev_bundle';
import type { ConfigLoader, StudioModuleImporter } from './load_config';
import { createStudioImporter } from './load_config';
import type { StudioSetup } from './setup';
import { loadVite } from './vite';

/** Keeps the setup module's SSR graph available throughout a headless command. */
export const withStudioImporter = async <T>(
  configPath: string,
  {
    loader,
    setup,
  }: { loader?: ConfigLoader | undefined; setup?: StudioSetup | undefined },
  run: (importModule: StudioModuleImporter) => Promise<T>
): Promise<T> => {
  if (setup === undefined) {
    return run(createStudioImporter(configPath, { loader }));
  }
  const modules = await loadVite();
  const server = await modules.vite.createServer(
    devViteConfig({ configPath, modules, setup })
  );
  try {
    const runner = modules.vite.createServerModuleRunner(
      server.environments.ssr,
      { hmr: false }
    );
    try {
      return await run((path) => runner.import(path));
    } finally {
      await runner.close();
    }
  } finally {
    await server.close();
  }
};
