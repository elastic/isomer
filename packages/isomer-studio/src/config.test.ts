/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createIsomerRuntime } from '@elastic/isomer-runtime';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { definePrimitivePack } from '@elastic/isomer-sdk';
import type {
  StudioAppProps as SdkStudioAppProps,
  StudioConfig as SdkStudioConfig,
} from '@elastic/isomer-sdk/studio';
import { expectTypeOf } from 'vitest';

import type { StudioConfig, StudioRuntime } from './config';
import { componentsPrimitives } from './fixtures/components_pack';
import { studioConfigFrom } from './node/load_config';

const pack = definePrimitivePack({
  id: 'components',
  primitives: componentsPrimitives,
});

describe("the SDK's StudioConfig", () => {
  it('types a config with only the SDK, around what createIsomerRuntime returns', () => {
    const config = {
      title: 'Components',
      runtime: createIsomerRuntime({ packs: [pack] }),
      createReactContext: (): StyledRenderContext => ({}),
      apps: [
        {
          id: 'demo',
          title: 'Demo',
          load: () =>
            Promise.resolve({
              default: (_props: SdkStudioAppProps) => null,
            }),
        },
      ],
    } satisfies SdkStudioConfig;
    expect(studioConfigFrom({ default: config }, 'config.ts').title).toBe(
      'Components'
    );
  });

  it('rejects a pack where the runtime belongs', () => {
    // @ts-expect-error A pack is not a runtime.
    const config = { runtime: pack } satisfies SdkStudioConfig;
    expect(config.runtime).toBe(pack);
  });
});

describe("the Studio's StudioConfig", () => {
  it("takes the SDK StudioConfig's parameters, runtime first", () => {
    interface Theme {
      name: string;
    }
    expectTypeOf<StudioConfig<StudioRuntime, Theme>>().toEqualTypeOf<
      SdkStudioConfig<StudioRuntime, Theme>
    >();
    // @ts-expect-error A theme is not a runtime.
    expectTypeOf<StudioConfig<Theme>>().not.toBeNever();
  });
});
