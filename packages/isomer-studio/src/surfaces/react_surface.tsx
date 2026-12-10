/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { Component, useLayoutEffect, useMemo } from 'react';
import { EuiCallOut } from '@elastic/eui';
import type { Composition } from '@elastic/isomer-sdk';

import { useStudio } from '../studio_context';

import type { CreateReactContext } from './adopt_stylesheet';
import { HtmlSurface } from './html_surface';
import { ShadowRootHost } from './shadow_root';
import { usePrependedStylesheets } from './stylesheet_files';

/** What a React preview with no context to render with shows instead. */
export const REACT_FALLBACK_LABEL = 'HTML (no React context)';

/** The surface `ReactSurface` draws with this config: `React`, or its `html` fallback. */
export const useReactPreviewLabel = (): string =>
  useStudio().createReactContext ? 'React' : REACT_FALLBACK_LABEL;

interface BoundaryState {
  error?: Error | undefined;
}

/** Keeps a renderer that throws on a half-edited node from taking the Studio down. */
class RenderBoundary extends Component<
  { children: ReactNode; resetKey: unknown },
  BoundaryState
> {
  state: BoundaryState = {};

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidUpdate({ resetKey }: { resetKey: unknown }) {
    if (resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: undefined });
    }
  }

  render() {
    const { error } = this.state;
    return error ? (
      <EuiCallOut
        announceOnMount
        size="s"
        color="danger"
        iconType="error"
        title="The React renderer threw"
        text={<p>{error.message}</p>}
      />
    ) : (
      this.props.children
    );
  }
}

export interface ReactSurfaceProps {
  composition: Composition;
  heading?: boolean | undefined;
  enhancements?: readonly string[] | undefined;
  /** Runs after each commit of the shadow root's content; the `html` fallback has no root to hand it. */
  onCommit?: ((root: ShadowRoot) => void) | undefined;
}

const ReactContent = ({
  root,
  composition,
  heading,
  enhancements,
  onCommit,
  createReactContext,
}: ReactSurfaceProps & {
  root: ShadowRoot;
  createReactContext: CreateReactContext;
}) => {
  const { runtime, stylesheetFileCss, theme } = useStudio();
  const context = useMemo(
    () => createReactContext(root, { theme }),
    [createReactContext, root, theme]
  );
  usePrependedStylesheets(root, stylesheetFileCss);
  useLayoutEffect(() => {
    onCommit?.(root);
  });
  return (
    <>
      {runtime.surfaces.react.render(composition, {
        wrapper: true,
        context,
        ...(heading === false ? { heading } : {}),
        ...(enhancements ? { enhancements } : {}),
      })}
    </>
  );
};

const HtmlContent = ({
  composition,
  heading,
  enhancements,
}: Pick<ReactSurfaceProps, 'composition' | 'heading' | 'enhancements'>) => {
  const { runtime, stylesheetFileCss = [] } = useStudio();
  const { html } = runtime.surfaces.html.render(composition, {
    scripts: 'host',
    ...(heading === false ? { heading } : {}),
    ...(enhancements ? { enhancements } : {}),
  });
  return (
    <HtmlSurface
      html={`${stylesheetFileCss.map((css) => `<style>${css}</style>`).join('')}${html}`}
      title={`${REACT_FALLBACK_LABEL} preview`}
    />
  );
};

/** The React surface in a shadow root, styled by the config or the runtime's style adapter, or the `html` surface when neither can. */
export const ReactSurface = ({
  composition,
  heading,
  enhancements,
  onCommit,
}: ReactSurfaceProps) => {
  const { createReactContext } = useStudio();

  return (
    <RenderBoundary resetKey={composition}>
      {createReactContext ? (
        <ShadowRootHost title="React preview">
          {(root) => (
            <ReactContent
              {...{
                root,
                composition,
                heading,
                enhancements,
                onCommit,
                createReactContext,
              }}
            />
          )}
        </ShadowRootHost>
      ) : (
        <HtmlContent {...{ composition, heading, enhancements }} />
      )}
    </RenderBoundary>
  );
};
