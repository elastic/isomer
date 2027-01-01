/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import {
  type Composition,
  primitiveExamples,
  type PrimitiveNode,
} from '@elastic/isomer-sdk';
import { describe, expect, it } from 'vitest';

import { chartsPack } from '../../pack';
import type { ChartNode } from '../../render/context';
import { resolveChart } from '../resolve_chart';

const view = (node: PrimitiveNode): Composition => ({
  type: 'composition',
  body: [node],
});

describe('legacyMetric', () => {
  const runtime = createIsomerRuntime({ packs: [chartsPack] });
  const cases = primitiveExamples(
    chartsPack.primitives.find(({ type }) => type === 'legacyMetric')!
  );
  it.each(cases)(
    '$name: the pack draws its tiles with no engine registered, and Slack sends a picture',
    ({ node }) => {
      const composition = view(node);
      const scene = resolveChart(node as ChartNode, { scheme: 'light' });
      if (scene.kind !== 'legacyMetric') {
        throw new Error(`resolved a ${scene.kind} Scene`);
      }
      const html = renderToStaticMarkup(
        createElement(
          'div',
          null,
          runtime.surfaces.react.render(composition, { heading: false })
        )
      );
      expect(html).not.toContain(
        renderToStaticMarkup(createElement('p', null, scene.summary))
      );
      for (const tile of scene.tiles) {
        expect(html).toContain(
          renderToStaticMarkup(createElement('b', null, tile.value.text)).slice(
            3,
            -4
          )
        );
      }
      expect(
        runtime.surfaces.slack.render(composition, { collectAssets: true })
          .assets
      ).toHaveLength(1);
    }
  );
});
