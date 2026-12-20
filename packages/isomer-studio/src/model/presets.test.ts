/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type {
  Composition,
  Frame,
  PrimitiveNode,
  StyledRenderContext,
} from '@elastic/isomer-sdk';

import type {
  StudioConfig,
  StudioPreset,
  StudioPresetFrame,
  StudioRuntime,
} from '../config';
import { componentsPack } from '../fixtures/components_pack';

import {
  applyPresets,
  type CreateStudioRuntime,
  presetProblems,
  withSharedThemes,
} from './presets';

const create: CreateStudioRuntime = (options) =>
  createIsomerRuntime<unknown, StyledRenderContext>(options);
const apply = (config: StudioConfig) => applyPresets(config, create);

const frame = (
  theme: StudioPresetFrame['theme'],
  wrap: StudioPresetFrame['wrap'] = (_header, body) =>
    createElement('div', null, body)
): StudioPresetFrame => ({
  defaultWidth: 320,
  theme,
  estimateHeight: () => 100,
  wrap,
});

// The fixture pack's callout; `PrimitiveNode` names no props of its own.
const node = { type: 'callout', body: 'Hi.' } as PrimitiveNode;

const base: StudioPreset = { name: 'Base', packs: [componentsPack] };

const trailOf = (context: unknown) =>
  (context as { trail?: unknown } | undefined)?.trail;

describe('presetProblems', () => {
  it('asks for a runtime or presets that bring packs', () => {
    expect(presetProblems({})).toEqual([
      'The config needs a runtime, or presets that bring packs.',
    ]);
    expect(presetProblems({ presets: [{ name: 'Empty' }] })).toEqual([
      'The config needs a runtime, or presets that bring packs.',
    ]);
    expect(presetProblems({ presets: [base] })).toEqual([]);
  });

  it('names a list that is not an array, a preset without a name, and a frame two presets bring', () => {
    expect(
      presetProblems({ presets: base as unknown as StudioPreset[] })
    ).toEqual(['presets must be an array of Studio presets.']);
    const card = frame({ light: undefined, dark: undefined });
    expect(
      presetProblems({
        presets: [
          { ...base, frames: { card } },
          { name: '' },
          { name: 'Other', frames: { card } },
        ],
      })
    ).toEqual([
      'presets[1] must be a Studio preset with a name.',
      'presets[2] ("Other") repeats the frame "card" of presets[0] ("Base").',
    ]);
  });
});

describe('withSharedThemes', () => {
  it('gives each frame every frame’s theme keys beneath its own', () => {
    const shared = withSharedThemes({
      slide: frame({ light: { ink: 'black' }, dark: { ink: 'white' } }),
      charts: frame({
        light: { ink: 'grey', scheme: 'light' },
        dark: { ink: 'silver', scheme: 'dark' },
      }),
      bare: frame({ light: undefined, dark: undefined }),
    });
    expect(shared.slide?.theme).toEqual({
      light: { ink: 'black', scheme: 'light' },
      dark: { ink: 'white', scheme: 'dark' },
    });
    expect(shared.charts?.theme.light).toEqual({
      ink: 'grey',
      scheme: 'light',
    });
    expect(shared.bare?.theme.dark).toEqual({ ink: 'silver', scheme: 'dark' });
  });

  it('keeps a class-backed frame’s methods and a theme’s getters', () => {
    class Palette {
      get ink() {
        return 'black';
      }
    }
    class Card {
      readonly defaultWidth = 320;
      readonly theme = { light: new Palette(), dark: new Palette() };
      estimateHeight() {
        return 100;
      }
      wrap(_header: unknown, body: unknown) {
        return createElement('div', null, body as never);
      }
    }
    const shared = withSharedThemes({
      card: new Card(),
      charts: frame({ light: { scheme: 'light' }, dark: { scheme: 'dark' } }),
    });
    const card = shared.card as unknown as Card;
    expect(card).toBeInstanceOf(Card);
    expect(card.estimateHeight()).toBe(100);
    expect(card.theme.light.ink).toBe('black');
    expect((card.theme.dark as unknown as { scheme: string }).scheme).toBe(
      'dark'
    );
  });

  it('shares themes with frozen frames and frozen themes', () => {
    const slide = Object.freeze(
      frame(Object.freeze({ light: Object.freeze({ ink: 'black' }), dark: {} }))
    );
    const shared = withSharedThemes({
      slide,
      charts: frame({ light: { scheme: 'light' }, dark: { scheme: 'dark' } }),
    });
    expect(shared.slide?.theme.light).toEqual({
      ink: 'black',
      scheme: 'light',
    });
    expect(shared.slide?.estimateHeight).toBe(slide.estimateHeight);
  });

  it('leaves themes alone where no frame has keys', () => {
    expect(
      withSharedThemes({ card: frame({ light: undefined, dark: undefined }) })
        .card?.theme
    ).toEqual({ light: undefined, dark: undefined });
  });
});

describe('applyPresets', () => {
  it('builds the runtime from the presets’ packs and frames, the first preset’s first frame by default', () => {
    const seen: unknown[] = [];
    const recording = (name: string) =>
      frame({ light: { name }, dark: { name } }, (_header, body, { theme }) => {
        seen.push(theme);
        return createElement('div', null, body);
      });
    const { runtime } = apply({
      presets: [
        { ...base, frames: { first: recording('first') } },
        { name: 'Second', frames: { second: recording('second') } },
      ],
    });
    expect(runtime.primitives.map(({ type }) => type)).toContain('callout');
    runtime.surfaces.snapshot?.render({ type: 'view', body: [node] });
    runtime.surfaces.snapshot?.render(
      { type: 'view', body: [node] },
      { frame: 'second' }
    );
    // Each frame reads its own keys over the other's.
    expect(seen).toEqual([{ name: 'first' }, { name: 'second' }]);
  });

  it('takes the default frame in preset order, whatever the frames are named', () => {
    const seen: unknown[] = [];
    const recording = (name: string) =>
      frame({ light: { name }, dark: { name } }, (_header, body, { theme }) => {
        seen.push(theme);
        return createElement('div', null, body);
      });
    const { runtime } = apply({
      presets: [
        { ...base, frames: { slide: recording('slide') } },
        { name: 'Numbered', frames: { '0': recording('zero') } },
      ],
    });
    runtime.surfaces.snapshot?.render({ type: 'view', body: [node] });
    expect(seen).toEqual([{ name: 'slide' }]);
  });

  it('sets a preset’s context fields without copying the context, so a class-backed one keeps its methods', () => {
    class Context {
      resolveClassName() {
        return 'kept';
      }
    }
    const context = apply({
      presets: [{ ...base, reactContext: () => ({ scheme: 'dark' }) }],
      createReactContext: () => new Context(),
    }).createReactContext?.(
      document.createElement('div').attachShadow({ mode: 'open' }),
      { theme: 'dark' }
    ) as (StyledRenderContext & { scheme?: string }) | undefined;
    expect(context?.resolveClassName?.({} as never)).toBe('kept');
    expect(context?.scheme).toBe('dark');
  });

  it('passes a config without presets through as it is, reading none of its fields', () => {
    const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
      packs: [componentsPack],
    });
    const config = {
      runtime,
      get title(): string {
        throw new Error('read');
      },
    };
    expect(apply(config)).toBe(config);
  });

  it('keeps the config’s runtime over the presets’ packs', () => {
    const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
      packs: [componentsPack],
    });
    expect(apply({ runtime, presets: [base] }).runtime).toBe(runtime);
  });

  it('hands a runtime function the presets’ packs and shared-theme frames, to build on with its own', () => {
    type Theme = { name: string; other?: string };
    const seen: unknown[] = [];
    const recording = (name: string) =>
      frame({ light: { name }, dark: { name } }, (_header, body, { theme }) => {
        seen.push(theme);
        return createElement('div', null, body);
      });
    const own: Frame<Theme> = {
      defaultWidth: 320,
      theme: { light: { name: 'own' }, dark: { name: 'own' } },
      estimateHeight: () => 100,
      wrap: (_header, body, { theme }) => {
        seen.push(theme);
        return createElement('div', null, body);
      },
    };
    const config: StudioConfig<StudioRuntime, Theme> = {
      presets: [
        { ...base, frames: { first: recording('first') } },
        {
          name: 'Second',
          frames: {
            second: frame({ light: { other: 'o' }, dark: { other: 'o' } }),
          },
        },
      ],
      runtime: ({ packs, frames = {}, defaultFrame = 'own' }) =>
        createIsomerRuntime<unknown, StyledRenderContext, Theme>({
          packs,
          frames: { ...frames, own },
          defaultFrame,
        }),
    };
    const { runtime } = applyPresets(config as StudioConfig, create);
    expect(runtime.primitives.map(({ type }) => type)).toContain('callout');
    runtime.surfaces.snapshot?.render({ type: 'view', body: [node] });
    runtime.surfaces.snapshot?.render(
      { type: 'view', body: [node] },
      { frame: 'own' }
    );
    expect(seen).toEqual([{ name: 'first', other: 'o' }, { name: 'own' }]);
  });

  it('hands a runtime function no frames when no preset brings one, and rejects what is not a runtime', () => {
    const inputs: unknown[] = [];
    apply({
      presets: [base],
      runtime: (given) => {
        inputs.push(given);
        return createIsomerRuntime<unknown, StyledRenderContext>(given);
      },
    });
    expect(inputs).toEqual([{ packs: [componentsPack] }]);
    expect(() =>
      apply({ runtime: () => ({}) as unknown as StudioRuntime })
    ).toThrow("The config's runtime function must return a runtime.");
  });

  it('joins stylesheets, stylesheet files and apps in preset order, the config’s last', () => {
    const load = () => Promise.reject(new Error('not loaded'));
    const config = apply({
      presets: [
        {
          ...base,
          stylesheet: () => '.a {}',
          stylesheetFiles: ['./a.css'],
          apps: [{ id: 'a', title: 'A', load }],
        },
        { name: 'B', stylesheet: () => '.b {}', stylesheetFiles: ['./b.css'] },
      ],
      stylesheet: () => '.own {}',
      stylesheetFiles: [{ css: '.own {}' }],
      apps: [{ id: 'own', title: 'Own', load }],
    });
    expect(config.stylesheet?.()).toBe('.a {}\n.b {}\n.own {}');
    expect(config.stylesheetFiles).toEqual([
      './a.css',
      './b.css',
      { css: '.own {}' },
    ]);
    expect(config.apps?.map(({ id }) => id)).toEqual(['a', 'own']);
  });

  it('extends the React context in preset order, from the config’s own or else the live context', () => {
    const root = document.createElement('div').attachShadow({ mode: 'open' });
    const trail =
      (name: string) =>
      (context: StyledRenderContext, { theme }: { theme: string }) => ({
        trail: [
          ...((context as { trail?: string[] }).trail ?? []),
          name,
          theme,
        ],
      });
    const presets: StudioPreset[] = [
      { ...base, reactContext: trail('a') },
      { name: 'B', reactContext: trail('b') },
    ];
    const own = vi.fn(() => ({ trail: ['own'] }) as StyledRenderContext);
    expect(
      trailOf(
        apply({ presets, createReactContext: own }).createReactContext?.(root, {
          theme: 'dark',
        })
      )
    ).toEqual(['own', 'a', 'dark', 'b', 'dark']);
    expect(own).toHaveBeenCalledWith(root, { theme: 'dark' });

    const runtime = createIsomerRuntime<unknown, StyledRenderContext>({
      packs: [componentsPack],
    });
    const withLive = {
      ...runtime,
      surfaces: {
        ...runtime.surfaces,
        react: {
          ...runtime.surfaces.react,
          createLiveRenderContext: () =>
            ({ trail: ['live'] }) as StyledRenderContext,
        },
      },
    };
    expect(
      trailOf(
        apply({ runtime: withLive, presets }).createReactContext?.(root, {
          theme: 'light',
        })
      )
    ).toEqual(['live', 'a', 'light', 'b', 'light']);
  });

  it('previews a node through the first preset that knows it, else in a view, unless the config previews it', () => {
    const composition: Composition = {
      type: 'view',
      body: [node],
      title: 'Known',
    };
    const presets: StudioPreset[] = [
      { ...base, previewExample: () => undefined },
      { name: 'Knows', previewExample: () => composition },
    ];
    expect(apply({ presets }).previewExample?.(node)).toBe(composition);
    expect(
      apply({
        presets: [base, { name: 'None', previewExample: () => undefined }],
      }).previewExample?.(node)
    ).toEqual({ type: 'view', body: [node] });
    const own = (): Composition => ({ type: 'view', body: [] });
    expect(apply({ presets, previewExample: own }).previewExample).toBe(own);
  });

  it('draws in the first frame a preset names, and features the config’s own list over theirs', () => {
    const config = apply({
      presets: [
        { ...base, snapshotFrame: () => undefined, featured: ['callout'] },
        {
          name: 'Charts',
          snapshotFrame: () => 'charts',
          featured: ['statGroup'],
        },
      ],
    });
    expect(config.snapshotFrame?.({ type: 'view', body: [] })).toBe('charts');
    expect(config.featured).toEqual(['callout', 'statGroup']);
    expect(
      apply({
        presets: [{ ...base, featured: ['callout'] }],
        featured: [],
      }).featured
    ).toEqual([]);
  });

  it('throws what presetProblems finds', () => {
    expect(() => apply({ presets: [{ name: 'Empty' }] })).toThrow(
      'The config needs a runtime, or presets that bring packs.'
    );
  });
});
