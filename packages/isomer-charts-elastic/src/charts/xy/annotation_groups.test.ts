/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// @vitest-environment jsdom

import { resolveChart } from '@elastic/isomer-primitives-charts/resolve';
import {
  type SceneAnnotation,
  xyInteractiveScene,
  type XyScene,
  type XySceneLayer,
  xyTimeSeriesScene,
} from '@elastic/isomer-primitives-charts/scene';
import { xyChartExamples } from '@elastic/isomer-primitives-charts/schema';
import { describe, expect, it } from 'vitest';

import { debugState } from '../../shared/render.fixtures';
import { specIds } from '../../shared/specs.fixtures';
import { sceneSpecs } from '../../specs';

import { annotationGroups } from './annotation_groups';

type PointAnnotation = Extract<SceneAnnotation, { kind: 'point' }>;

const HOUR = 3_600_000;
const MINUTE = 60_000;
const RED = '#ff0000';
const BLUE = '#0000ff';
const WHITE = '#ffffff';

/** A point annotation `minutes` after the Scene's first x position. */
const pointIn =
  (scene: XyScene) =>
  (minutes: number, extra: Partial<PointAnnotation> = {}): PointAnnotation => ({
    kind: 'point',
    at: (scene.categories[0]!.x as number) + minutes * MINUTE,
    atText: '00:00',
    color: RED,
    ink: WHITE,
    tooltip: { entries: [] },
    ...extra,
  });

/** `scene` with only its series, then `annotations`. */
const withAnnotations = (
  scene: XyScene,
  annotations: SceneAnnotation[]
): XyScene => ({
  ...scene,
  layers: [
    ...scene.layers.filter(({ kind }) => kind === 'series'),
    ...annotations.map((annotation): XySceneLayer => ({
      kind: 'annotation',
      annotation,
    })),
  ],
});

/** Each annotation's group, in annotation order. */
const groupsOf = (scene: XyScene) => {
  const groups = annotationGroups(scene);
  return scene.layers.flatMap((layer, position) =>
    layer.kind === 'annotation' ? [groups.get(position)] : []
  );
};

/** The lines drawn, in annotation order. */
const drawnGroupsOf = (scene: XyScene) =>
  groupsOf(scene).filter((group) => group !== null);

const line = pointIn(xyTimeSeriesScene);
const START = xyTimeSeriesScene.categories[0]!.x as number;

describe('annotationGroups', () => {
  it('draws a bucket of several events as one line at its start, and a lone event at its own time', () => {
    const lone = line(130);
    expect(
      groupsOf(
        withAnnotations(xyTimeSeriesScene, [
          line(5, { label: 'Deploy' }),
          lone,
          line(20, { label: 'Deploy' }),
          line(50, { text: 'Rollback', label: 'Rollback 1.2' }),
        ])
      )
    ).toEqual([
      {
        annotation: {
          kind: 'point',
          at: START,
          atText: '00:00',
          label: 'Deploy, Rollback',
          color: RED,
          ink: WHITE,
          tooltip: { entries: [] },
        },
        count: 3,
      },
      { annotation: lone, count: 1 },
      null,
      null,
    ]);
  });

  it('keeps a style every event shares, and falls back to the Scene’s default annotation color and line', () => {
    const dotted = { width: 2, dash: 'dotted' } as const;
    const [same, mixed] = drawnGroupsOf(
      withAnnotations(xyTimeSeriesScene, [
        line(0, { line: dotted }),
        line(10, { line: dotted }),
        line(60, { line: dotted }),
        line(70, { color: BLUE, line: { width: 2, dash: 'dashed' } }),
      ])
    );
    expect(same?.annotation).toMatchObject({
      color: RED,
      ink: WHITE,
      line: dotted,
    });
    expect(mixed?.annotation).toMatchObject({
      color: xyTimeSeriesScene.chrome.textSubdued,
      ink: xyTimeSeriesScene.subduedInk,
    });
    expect(mixed?.annotation).not.toHaveProperty('line');
  });

  it('joins the events’ tooltip entries, with a header only when they share one', () => {
    const entry = (label: string) => ({ label, value: '' });
    const [group] = groupsOf(
      withAnnotations(xyTimeSeriesScene, [
        line(0, { tooltip: { header: '00:00', entries: [entry('a')] } }),
        line(1, { tooltip: { header: '00:01', entries: [entry('b')] } }),
      ])
    );
    expect(group?.annotation.tooltip).toEqual({
      entries: [entry('a'), entry('b')],
    });
  });

  it('centers a group on its bucket when the chart draws bars, as Kibana does', () => {
    const bars = pointIn(xyInteractiveScene);
    const start = xyInteractiveScene.categories[0]!.x as number;
    const [group] = groupsOf(
      withAnnotations(xyInteractiveScene, [bars(5), bars(25)])
    );
    expect(group?.annotation.at).toBe(start + HOUR / 2);
  });

  it('buckets by the stated interval, yielding to a narrower spacing between x positions', () => {
    const scene = (interval: number): XyScene =>
      withAnnotations(
        {
          ...xyTimeSeriesScene,
          axes: {
            ...xyTimeSeriesScene.axes,
            x: { ...xyTimeSeriesScene.axes.x, interval },
          },
        },
        [line(0), line(40)]
      );
    expect(groupsOf(scene(30 * MINUTE)).map((group) => group?.count)).toEqual([
      1, 1,
    ]);
    expect(
      groupsOf(scene(4 * HOUR)).map((group) => group && group.count)
    ).toEqual([2, null]);
  });

  it('groups only events at one x without a bucket width', () => {
    const single: XyScene = {
      ...xyTimeSeriesScene,
      categories: xyTimeSeriesScene.categories.slice(0, 1),
    };
    const groups = groupsOf(
      withAnnotations(single, [line(0), line(1), line(0)])
    );
    expect(groups.map((group) => group && group.count)).toEqual([2, 1, null]);
    expect(groups[0]?.annotation.at).toBe(START);
  });

  it('leaves range annotations alone', () => {
    const scene = withAnnotations(xyTimeSeriesScene, [
      line(0),
      {
        kind: 'range',
        from: START,
        fromText: '00:00',
        to: START + HOUR,
        toText: '01:00',
        color: BLUE,
        fill: 'inside',
        tooltip: { entries: [] },
      },
      line(1),
    ]);
    expect(groupsOf(scene).map((group) => group && group.count)).toEqual([
      2,
      undefined,
      null,
    ]);
  });
});

describe('elastic-charts renderer: grouped point annotations', () => {
  it('draws the dense example’s 16 events as one line per hourly bucket, centered on its bar', async () => {
    const node = xyChartExamples.find(
      ({ name }) => name === 'Dense annotations per bucket'
    )!.node;
    const resolved = resolveChart(node, { scheme: 'light' });
    const { annotations = [] } = await debugState(resolved);
    const first = resolved.categories[0]!.x as number;
    const bucket = (hour: number) => first + hour * HOUR + HOUR / 2;
    expect(
      annotations.map(({ data, style }) => [
        'dataValue' in data ? (data.dataValue as unknown) : undefined,
        'line' in style ? style.line?.stroke : undefined,
      ])
    ).toEqual([
      [bucket(0), '#F6726A'],
      [first + 70 * MINUTE, '#F6726A'],
      [bucket(2), resolved.chrome.textSubdued],
      [first + 250 * MINUTE, '#F6726A'],
      [bucket(6), '#F6726A'],
      [bucket(7), '#F6726A'],
      [bucket(10), resolved.chrome.textSubdued],
    ]);
  });

  const scene = withAnnotations(xyTimeSeriesScene, [
    line(5),
    line(20),
    line(40),
    line(130),
  ]);

  it('hands Elastic Charts one line annotation per bucket, keeping its first event’s id', () => {
    expect(
      specIds(sceneSpecs(scene, { environment: 'browser' })).filter((id) =>
        id.startsWith('annotation-')
      )
    ).toEqual(['annotation-0', 'annotation-3']);
  });

  it('draws one line per bucket', async () => {
    const { annotations = [] } = await debugState(scene);
    expect(
      annotations.map(({ id, data }) => ({
        id,
        dataValue:
          'dataValue' in data ? (data.dataValue as unknown) : undefined,
      }))
    ).toEqual([
      { id: 'annotation-0', dataValue: START },
      { id: 'annotation-3', dataValue: START + 130 * MINUTE },
    ]);
  });
});
