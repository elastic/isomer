/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FrameMap, IsomerRuntimeOptions } from '@elastic/isomer-runtime';
import {
  type Composition,
  contextWith,
  type PrimitiveNode,
  type StyledRenderContext,
} from '@elastic/isomer-sdk';

import type {
  LoadedStudioConfig,
  StudioConfig,
  StudioPreset,
  StudioPresetFrame,
  StudioRuntime,
  StudioRuntimeInputs,
  StudioTheme,
} from '../config';

import { isRecord } from './is_record';

// A preset typed for the SDK's structural runtime takes the Studio's, which satisfies it.
const presetsOf = ({
  presets = [],
}: Pick<StudioConfig, 'presets'>): readonly StudioPreset[] =>
  presets as readonly StudioPreset[];

const labelOf = (name: string, index: number) =>
  `presets[${index}] ("${name}")`;

/** What is wrong with a config's `presets`, one line per problem. Runs in Node and the browser. */
export const presetProblems = ({
  runtime,
  presets,
}: Pick<StudioConfig, 'runtime' | 'presets'>): string[] => {
  if (presets === undefined) {
    return runtime === undefined
      ? ['The config needs a runtime, or presets that bring packs.']
      : [];
  }
  if (!Array.isArray(presets)) {
    return ['presets must be an array of Studio presets.'];
  }
  const problems: string[] = [];
  const frames = new Map<string, string>();
  presets.forEach((preset: unknown, index) => {
    if (!isRecord(preset) || typeof preset.name !== 'string' || !preset.name) {
      problems.push(`presets[${index}] must be a Studio preset with a name.`);
      return;
    }
    const label = labelOf(preset.name, index);
    Object.keys(isRecord(preset.frames) ? preset.frames : {}).forEach(
      (frame) => {
        const earlier = frames.get(frame);
        if (earlier) {
          problems.push(`${label} repeats the frame "${frame}" of ${earlier}.`);
        } else {
          frames.set(frame, label);
        }
      }
    );
  });
  const packs = presets.some(
    (preset: unknown) =>
      isRecord(preset) && Array.isArray(preset.packs) && preset.packs.length
  );
  if (runtime === undefined && !packs) {
    problems.push('The config needs a runtime, or presets that bring packs.');
  }
  return problems;
};

/** Each frame with every frame's theme keys beneath its own, so frames written for different themes share a runtime. */
export const withSharedThemes = (
  frames: Readonly<Record<string, StudioPresetFrame>>
): Record<string, StudioPresetFrame> => {
  const all = Object.values(frames);
  const shared = (own: unknown, mode: StudioTheme): unknown => {
    const others = all.map(({ theme }) => theme[mode]).filter(isRecord);
    if (!others.length) {
      return own;
    }
    if (!isRecord(own)) {
      return Object.assign({}, ...others);
    }
    const merged = cloneOf(own);
    others.forEach((other) =>
      Object.keys(other).forEach((key) => {
        if (!(key in merged)) {
          Object.defineProperty(merged, key, {
            value: other[key],
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
      })
    );
    return merged;
  };
  return Object.fromEntries(
    Object.entries(frames).map(([name, frame]) => {
      const withTheme = cloneOf(frame, {
        theme: {
          value: {
            light: shared(frame.theme.light, 'light'),
            dark: shared(frame.theme.dark, 'dark'),
          },
          enumerable: true,
          writable: true,
          configurable: true,
        },
      });
      return [name, withTheme];
    })
  );
};

/**
 * `value`'s own properties, getters included, on its own prototype, so a class instance keeps its methods, with
 * `replacing` in place of the properties it names; a frozen `value` gives an extensible clone.
 */
const cloneOf = <T extends object>(
  value: T,
  replacing: PropertyDescriptorMap = {}
): T =>
  Object.create(Object.getPrototypeOf(value) as object | null, {
    ...Object.getOwnPropertyDescriptors(value),
    ...replacing,
  }) as T;

/** What builds the runtime presets describe, loaded by the caller so Node resolves it after the project's hooks. */
export type CreateStudioRuntime = (
  options: IsomerRuntimeOptions<unknown, StyledRenderContext, never>
) => StudioRuntime;

/** The presets' packs and frames, as the Studio builds a runtime from them or hands them to the config's `runtime` function. */
const inputsOf = (
  presets: readonly StudioPreset[]
): StudioRuntimeInputs<never> => {
  const packs = presets.flatMap(({ packs = [] }) => packs);
  // In preset order: an object would enumerate a frame named like an integer first.
  const entries = presets.flatMap(({ frames = {} }) => Object.entries(frames));
  const [first] = entries;
  if (first === undefined) {
    return { packs };
  }
  return {
    packs,
    // Every frame now carries the theme keys of every other, which is all any `wrap` reads.
    frames: withSharedThemes(
      Object.fromEntries(entries)
    ) as unknown as FrameMap<never>,
    defaultFrame: first[0],
  };
};

const runtimeOf = (
  { runtime }: StudioConfig,
  presets: readonly StudioPreset[],
  createRuntime: CreateStudioRuntime
): StudioRuntime => {
  if (typeof runtime !== 'function') {
    return runtime ?? createRuntime(inputsOf(presets));
  }
  const built = runtime(inputsOf(presets));
  if (!isRecord(built) || !isRecord(built.surfaces)) {
    throw new Error("The config's runtime function must return a runtime.");
  }
  return built;
};

const joined = <T>(lists: readonly (readonly T[] | undefined)[]) => {
  const items = lists.flatMap((list) => list ?? []);
  return items.length ? items : undefined;
};

const firstAnswer =
  <TArg, TResult>(
    answers: readonly ((arg: TArg) => TResult | undefined)[]
  ): ((arg: TArg) => TResult | undefined) =>
  (arg) => {
    for (const answer of answers) {
      const result = answer(arg);
      if (result !== undefined) {
        return result;
      }
    }
    return undefined;
  };

const hasRuntime = (config: StudioConfig): config is LoadedStudioConfig =>
  config.runtime !== undefined && typeof config.runtime !== 'function';

const defined = <T>(items: readonly (T | undefined)[]): T[] =>
  items.filter((item): item is T => item !== undefined);

/**
 * `config` with its presets merged in, and a runtime built from their packs and frames when it has none, or by its
 * `runtime` function from them.
 * The config's own fields win: a function or list it sets replaces the presets', except `stylesheet`,
 * `stylesheetFiles` and `apps`, which add to theirs, and `createReactContext`, which the presets extend.
 */
export const applyPresets = (
  config: StudioConfig,
  createRuntime: CreateStudioRuntime
): LoadedStudioConfig => {
  const problems = presetProblems(config);
  if (problems.length) {
    throw new Error(problems.join('\n'));
  }
  const presets = presetsOf(config);
  if (!presets.length && hasRuntime(config)) {
    return config;
  }
  const runtime = runtimeOf(config, presets, createRuntime);

  const stylesheets = defined([
    ...presets.map(({ stylesheet }) => stylesheet),
    config.stylesheet,
  ]);
  const extensions = defined(presets.map(({ reactContext }) => reactContext));
  const { createReactContext: own } = config;
  const previews = defined(presets.map(({ previewExample }) => previewExample));
  const frames = defined(presets.map(({ snapshotFrame }) => snapshotFrame));
  const stylesheetFiles = joined([
    ...presets.map(({ stylesheetFiles }) => stylesheetFiles),
    config.stylesheetFiles,
  ]);
  const apps = joined([...presets.map(({ apps }) => apps), config.apps]);
  const featured =
    config.featured ?? joined(presets.map(({ featured }) => featured));

  const previewOf = firstAnswer(previews);
  return {
    ...config,
    runtime,
    ...(stylesheets.length
      ? {
          stylesheet: () =>
            stylesheets.map((stylesheet) => stylesheet()).join('\n'),
        }
      : {}),
    ...(stylesheetFiles ? { stylesheetFiles } : {}),
    ...(extensions.length
      ? {
          createReactContext: (
            root: ShadowRoot,
            { theme }: { theme: StudioTheme }
          ) =>
            extensions.reduce(
              (context, extend) =>
                Object.entries(extend(context, { root, theme })).reduce(
                  (extended, [key, value]) => contextWith(extended, key, value),
                  context
                ),
              (own
                ? own(root, { theme })
                : runtime.surfaces.react.createLiveRenderContext?.(root)) ?? {}
            ),
        }
      : {}),
    ...(!config.previewExample && previews.length
      ? {
          previewExample: (node: PrimitiveNode): Composition =>
            previewOf(node) ?? { type: 'view', body: [node] },
        }
      : {}),
    ...(!config.snapshotFrame && frames.length
      ? { snapshotFrame: firstAnswer(frames) }
      : {}),
    ...(apps ? { apps } : {}),
    ...(featured ? { featured } : {}),
  };
};
