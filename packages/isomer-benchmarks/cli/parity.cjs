/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// What `compare` checks a chart engine drew the same with either build: every
// example of every primitive in the charts pack, light and dark, through the
// `snapshot` surface and to PNG at 1×, each hashed, markup and PNG apart.

const failureMessage = (error) => {
  try {
    return String(error?.message ?? error);
  } catch {
    return undefined;
  }
};
const failureCauses = (error) => {
  const pending = [error];
  const seen = new Set();
  const messages = [];
  for (const current of pending) {
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    messages.push(failureMessage(current));
    try {
      if (current?.cause !== undefined) {
        pending.push(current.cause);
      }
      if (current instanceof AggregateError) {
        pending.push(...current.errors);
      }
    } catch {
      continue;
    }
  }
  return messages.slice(1).filter((message) => message !== undefined);
};

const audit =
  process.env.ISOMER_BENCH_AUDIT === '1' ? require('./audit_shared.cjs') : null;

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');

const { createDrawingTracker } = require('../lib/cjs/drawing.js');

const PACKAGE = resolve(__dirname, '..');

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

const run = async ({
  base,
  engine,
  corpusFile,
  collect = false,
  coverage = false,
}) => {
  const requireFrom = createRequire(join(base, 'noop.js'));
  const { createIsomerRuntime } = requireFrom('@elastic/isomer-runtime');
  const { isVisibleOnSurface, primitiveExamples } = requireFrom(
    '@elastic/isomer-sdk'
  );
  const { chartsFrame, createChartsPack } = requireFrom(
    '@elastic/isomer-primitives-charts'
  );
  if (collect) {
    return {
      corpus: createChartsPack().primitives.flatMap((definition) =>
        primitiveExamples(definition).map(({ node }, index) => ({
          key: `${definition.type}#${index}`,
          node,
        }))
      ),
    };
  }
  const sdkRequire = createRequire(requireFrom.resolve('@elastic/isomer-sdk'));
  const tracker = createDrawingTracker(sdkRequire('react'));
  const counted = (renderer) => ({
    get id() {
      return renderer.id;
    },
    get environments() {
      return renderer.environments;
    },
    get sized() {
      return renderer.sized;
    },
    get fluid() {
      return renderer.fluid;
    },
    supports: (kind) => renderer.supports(kind),
    render: (scene, env) =>
      tracker.wrap(env.nodeId, renderer.render(scene, env)),
  });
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
  // A chart the engine fails on would draw the same failure note on both sides.
  const renderers = createRenderers();
  const pack = createChartsPack({
    sceneRenderers: coverage ? renderers.map(counted) : renderers,
    onFailure: (error) => {
      throw error;
    },
  });
  const runtime = createIsomerRuntime({
    packs: [pack],
    frames: { charts: chartsFrame },
    formats: takumi.formats,
  });

  const drawn = {};
  const identify = (node, id) =>
    node.type === 'grid'
      ? {
          ...node,
          sections: node.sections?.map((section, sectionIndex) => ({
            ...section,
            panels: section.panels.map((panel, index) => ({
              ...panel,
              node: identify(
                panel.node,
                `${id}-section-${sectionIndex}-${index}`
              ),
            })),
          })),
          panels: node.panels.map((panel, index) => ({
            ...panel,
            node: identify(panel.node, `${id}-${index}`),
          })),
        }
      : { ...node, id };
  const chartIds = (node) =>
    !isVisibleOnSurface(node, 'snapshot')
      ? []
      : node.type === 'grid'
        ? [
            ...node.panels.flatMap(({ node: panel }) => chartIds(panel)),
            ...(node.sections ?? [])
              .filter(({ collapsed }) => !collapsed)
              .flatMap(({ panels }) =>
                panels.flatMap(({ node: panel }) => chartIds(panel))
              ),
          ]
        : node.type === 'unsupported'
          ? []
          : [node.id];
  for (const { key: example, node: original } of JSON.parse(
    readFileSync(corpusFile, 'utf8')
  )) {
    for (const theme of ['light', 'dark']) {
      const key = `${example} ${theme}`;
      audit?.recordScope(key);
      try {
        const validation = runtime.validate({ type: 'view', body: [original] });
        if (!validation.valid) {
          throw new Error(
            validation.errors
              .map(({ path, message }) => `${path} ${message}`)
              .join('; ')
          );
        }
        const node = identify(validation.composition.body[0], 'chart');
        // Throws on a node that fails, rather than drawing a fallback both sides share.
        const snapshot = runtime.surfaces.snapshot.render(
          { ...validation.composition, body: [node] },
          {
            theme,
          }
        );
        let input = snapshot;
        let counts;
        if (coverage) {
          const tracked = tracker.inspect(snapshot.html);
          const expected = new Set(chartIds(node));
          const drawnIds = new Set(
            [...tracked.drawn].filter((id) => expected.has(id))
          );
          const missed = [...tracked.attempted].filter(
            (id) => expected.has(id) && !drawnIds.has(id)
          );
          if (missed.length > 0) {
            throw new Error(
              `the engine drew nothing for ${missed.length} of this example's charts`
            );
          }
          counts = {
            engineCharts: drawnIds.size,
            fallbackCharts: expected.size - drawnIds.size,
          };
          input = { ...snapshot, html: tracked.html };
        }
        const css = stylesheet
          ? `${stylesheet(theme)}\n${input.css}`
          : input.css;
        const png = await takumi.png(await takumi.fit({ ...input, css }), {
          scale: 1,
        });
        drawn[key] = coverage
          ? counts
          : {
              markup: hash(`${input.html}\n${css}`),
              png: hash(Buffer.from(png)),
            };
      } catch (error) {
        drawn[key] = {
          failed: failureMessage(error) ?? 'Drawing failed',
          causes: failureCauses(error),
        };
      } finally {
        audit?.recordScope(null);
      }
    }
  }
  return { drawn };
};

module.exports = { run };
