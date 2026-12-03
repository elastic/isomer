/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';

import type { StyledRenderContext } from '../../define/primitive_module';
import type { DistilleryHandle, PackDistillery } from '../../pack/distillery';
import { styleScopeOf } from '../style_scope';

import { createDistillateStyleAdapter } from './distillate';

/** A stand-in Distillery that records which handles each collector saw, and the scheme it rendered in. */
const distilleryOf = (moduleName: string) => {
  const handleList: DistilleryHandle[] = [];
  const seen = new WeakMap<object, DistilleryHandle[][]>();
  const distillery: PackDistillery = {
    registry: {
      module: (name) => (name === moduleName ? { handleList } : undefined),
    },
    artifactCollector: () => {
      const calls: DistilleryHandle[][] = [];
      const collector = {
        useHandles: (handles: readonly DistilleryHandle[]) => {
          calls.push([...handles]);
        },
      };
      seen.set(collector, calls);
      return collector;
    },
    renderStyles: (collector, _, options) =>
      seen
        .get(collector)!
        .flat()
        .map(({ readableName }) => `.${readableName}{${options?.scheme ?? ''}}`)
        .join(''),
  };
  const handle = (key: string): DistilleryHandle => {
    const created = { key, readableName: `${moduleName}-${key}`, moduleName };
    handleList.push(created);
    return created;
  };
  return { distillery, handle };
};

describe('createDistillateStyleAdapter', () => {
  it('records each handle in the distillery that owns it and joins their stylesheets in order', () => {
    const one = distilleryOf('one');
    const two = distilleryOf('two');
    const adapter = createDistillateStyleAdapter([
      one.distillery,
      two.distillery,
    ]);
    const collector = adapter.createCollector({});
    const { resolveClassName } = adapter.createRenderContext(collector, {});

    expect(resolveClassName?.(two.handle('b'), one.handle('a'))).toBe(
      'two-b one-a'
    );
    expect(adapter.renderStyles(collector, {})).toBe('.one-a{}\n.two-b{}');
    expect(adapter.renderStyles(collector, { scheme: 'dark' })).toBe(
      '.one-a{dark}\n.two-b{dark}'
    );
  });

  it('records a handle no registry owns in the first distillery', () => {
    const one = distilleryOf('one');
    const two = distilleryOf('two');
    const stray = { key: 'x', readableName: 'stray-x', moduleName: 'stray' };
    const adapter = createDistillateStyleAdapter([
      one.distillery,
      two.distillery,
    ]);
    const collector = adapter.createCollector({});

    adapter.createRenderContext(collector, {}).resolveClassName?.(stray);

    expect(adapter.renderStyles(collector, {})).toBe('.stray-x{}');
  });

  it('collects for a distillery listed twice once', () => {
    const one = distilleryOf('one');
    const adapter = createDistillateStyleAdapter([
      one.distillery,
      one.distillery,
    ]);
    const collector = adapter.createCollector({});

    adapter
      .createRenderContext(collector, {})
      .resolveClassName?.(one.handle('a'));

    expect(adapter.renderStyles(collector, {})).toBe('.one-a{}');
  });

  it("shares one style scope across a render's passes, and a new one per render", () => {
    const { distillery } = distilleryOf('one');
    const adapter = createDistillateStyleAdapter([distillery]);
    const collector = adapter.createCollector({});
    const scope = styleScopeOf(adapter.createRenderContext(collector, {}));

    expect(scope).toBeDefined();
    expect(styleScopeOf(adapter.createRenderContext(collector, {}))).toBe(
      scope
    );
    expect(
      styleScopeOf(adapter.createRenderContext(adapter.createCollector({}), {}))
    ).not.toBe(scope);
  });

  it("types the context by the distilleries' own handle", () => {
    interface EngineHandle extends DistilleryHandle {
      readonly declarations: Readonly<Record<string, string>>;
    }
    const adapter = createDistillateStyleAdapter([
      {} as PackDistillery<EngineHandle>,
    ]);

    expectTypeOf(adapter)
      .toHaveProperty('createRenderContext')
      .returns.toHaveProperty('resolveClassName')
      .exclude<undefined>()
      .parameters.toEqualTypeOf<EngineHandle[]>();
    expectTypeOf(adapter)
      .toHaveProperty('createLiveRenderContext')
      .exclude<undefined>()
      .returns.toHaveProperty('resolveClassName')
      .exclude<undefined>()
      .parameters.toEqualTypeOf<EngineHandle[]>();
    // A host hook typed by the default context still takes it.
    expectTypeOf(adapter)
      .toHaveProperty('createLiveRenderContext')
      .exclude<undefined>()
      .returns.toExtend<StyledRenderContext>();
  });

  describe('createLiveRenderContext', () => {
    /** A stand-in document whose `head`, and any shadow root on it, record appended styles. */
    const fakeDocument = () => {
      const created: { textContent: string | null }[] = [];
      const parentOf = () => {
        const children: object[] = [];
        return { children, appendChild: (node: object) => children.push(node) };
      };
      const head = parentOf();
      const document = {
        head,
        createElement: () => {
          const element = { textContent: null };
          created.push(element);
          return element;
        },
      };
      const shadow = { ...parentOf(), ownerDocument: document };
      return {
        document: document as unknown as Document,
        shadow: shadow as unknown as ShadowRoot,
        head,
        created,
      };
    };

    it("writes every distillery's rules to one style in the root as handles resolve", async () => {
      const one = distilleryOf('one');
      const two = distilleryOf('two');
      const adapter = createDistillateStyleAdapter([
        one.distillery,
        two.distillery,
      ]);
      const { document, head, created } = fakeDocument();
      const { resolveClassName } = adapter.createLiveRenderContext!(document);

      expect(resolveClassName?.(two.handle('b'), one.handle('a'))).toBe(
        'two-b one-a'
      );
      expect(created).toEqual([]);
      await Promise.resolve();
      expect(head.children).toEqual(created);
      expect(created.map(({ textContent }) => textContent)).toEqual([
        '.one-a{}\n.two-b{}',
      ]);

      resolveClassName?.(one.handle('c'));
      await Promise.resolve();
      expect(created).toHaveLength(1);
      expect(created[0]!.textContent).toBe('.one-a{}.one-c{}\n.two-b{}');
    });

    it('shares one context per root, and appends to a shadow root itself', async () => {
      const one = distilleryOf('one');
      const adapter = createDistillateStyleAdapter([one.distillery]);
      const { document, shadow, head, created } = fakeDocument();
      const context = adapter.createLiveRenderContext!(shadow);

      expect(adapter.createLiveRenderContext!(shadow)).toBe(context);
      expect(adapter.createLiveRenderContext!(document)).not.toBe(context);
      context.resolveClassName?.(one.handle('a'));
      await Promise.resolve();
      expect(head.children).toEqual([]);
      expect((shadow as unknown as { children: object[] }).children).toEqual(
        created
      );
    });
  });
});
