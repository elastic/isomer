/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// What `compare` checks two checkouts draw the same: every example of every
// primitive in the charts pack, light and dark, through the `snapshot`
// surface with a config's engine and to PNG at 1×, each hashed, markup and
// PNG apart.

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');

const { rootTypeOf } = require('./discriminator.cjs');

const PACKAGE = resolve(__dirname, '..');

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

const run = async ({ base, engine }) => {
  const requireFrom = createRequire(join(base, 'noop.js'));
  const { createIsomerRuntime } = requireFrom('@elastic/isomer-runtime');
  const { primitiveExamples } = requireFrom('@elastic/isomer-sdk');
  const { chartsFrame, createChartsPack } = requireFrom(
    '@elastic/isomer-primitives-charts'
  );
  const { createRenderers, stylesheet } = require(engine);
  const takumi = requireFrom(
    '@elastic/isomer-image-takumi'
  ).createTakumiImageBackend({
    fonts: [400, 500, 600, 700].map((weight) => ({
      name: 'Inter',
      weight,
      style: 'normal',
      data: () =>
        readFileSync(
          require.resolve(
            `@fontsource/inter/files/inter-latin-${weight}-normal.woff2`,
            { paths: [PACKAGE] }
          )
        ),
    })),
  });
  // What the engine was asked to draw in the current example, and what it drew something for.
  let asked = 0;
  let drew = 0;
  const counted = (renderer) =>
    Object.create(renderer, {
      supports: { value: (kind) => renderer.supports(kind) },
      render: {
        value: (scene, env) => {
          asked += 1;
          const drawing = renderer.render(scene, env);
          if (drawing !== null && drawing !== undefined && drawing !== false) {
            drew += 1;
          }
          return drawing;
        },
      },
    });
  // A chart the engine fails on would draw the same failure note in both checkouts.
  const pack = createChartsPack({
    sceneRenderers: createRenderers().map(counted),
    onFailure: (error) => {
      throw error;
    },
  });
  const runtime = createIsomerRuntime({
    packs: [pack],
    frames: { charts: chartsFrame },
    formats: takumi.formats,
  });
  const rootType = rootTypeOf(runtime);

  const drawn = {};
  for (const definition of pack.primitives) {
    for (const [index, { node }] of primitiveExamples(definition).entries()) {
      for (const theme of ['light', 'dark']) {
        // A new task, so the charts pack's per-task scene cache can't answer for the engine.
        await new Promise((done) => setImmediate(done));
        asked = 0;
        drew = 0;
        try {
          const validation = runtime.validate({
            type: rootType,
            body: [node],
          });
          if (!validation.valid) {
            throw new Error(
              `invalid: ${validation.errors.map(({ path, message }) => `${path} ${message}`).join('; ')}`
            );
          }
          const input = runtime.surfaces.snapshot.render(
            validation.composition,
            { theme }
          );
          if (drew < asked) {
            throw new Error('the engine drew nothing for a chart it supports');
          }
          const css = stylesheet
            ? `${stylesheet(theme)}\n${input.css}`
            : input.css;
          const png = await takumi.png(await takumi.fit({ ...input, css }), {
            scale: 1,
          });
          drawn[`${definition.type}#${index} ${theme}`] = {
            markup: hash(`${input.html}\n${css}`),
            png: hash(png),
            engine: drew > 0,
          };
        } catch (error) {
          drawn[`${definition.type}#${index} ${theme}`] = {
            failed: error instanceof Error ? error.message : String(error),
          };
        }
      }
    }
  }
  return { drawn };
};

module.exports = { run };
