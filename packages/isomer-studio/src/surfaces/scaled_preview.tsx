/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { PreviewZoom } from '@elastic/isomer-sdk/studio';
import { css } from '@emotion/react';

import {
  PaintedCanvas,
  usePreviewBackground,
  usePreviewFrame,
} from './preview_background';

export type { PreviewZoom };

export interface ScaledPreviewProps {
  zoom?: PreviewZoom | undefined;
  /** With `fit`, also scales content down to this height. */
  maxHeight?: number | undefined;
  /** Told the width the content lays out in, in whole pixels, once measured and whenever it changes. */
  onLayoutWidth?: ((width: number) => void) | undefined;
  /** Frames the content at its own width, as an image has, rather than filling the layout width. */
  isIntrinsic?: boolean | undefined;
  children: ReactNode;
}

interface Size {
  width: number;
  height: number;
}

const sameSize = (a: Size, b: Size) =>
  a.width === b.width && a.height === b.height;

/** Grows with content wider than the layout width, which `ResizeObserver` reports where overflow alone is not. */
const contentBoxStyles = css`
  width: fit-content;
  min-width: 100%;
`;

const scaleFor = (
  zoom: PreviewZoom,
  available: number,
  content: Size,
  maxHeight: number | undefined
): number =>
  zoom === 'fit'
    ? Math.min(
        1,
        available / content.width,
        maxHeight && content.height ? maxHeight / content.height : 1
      )
    : zoom;

/**
 * Lays `children` out at the width the zoom implies and scales them to it.
 *
 * Fluid content fills the container at every zoom; content with a fixed
 * width, such as a 1920px slide, keeps it and is scaled as a whole.
 */
export const ScaledPreview = ({
  zoom = 'fit',
  maxHeight,
  onLayoutWidth,
  isIntrinsic = false,
  children,
}: ScaledPreviewProps) => {
  const background = usePreviewBackground();
  const painted = useContext(PaintedCanvas);
  const frame = usePreviewFrame();
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const contentBox = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [content, setContent] = useState<Size>({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const outerElement = outer.current;
    const innerElement = inner.current;
    const contentElement = contentBox.current;
    if (!outerElement || !innerElement || !contentElement) {
      return;
    }
    const measure = () => {
      setAvailable(outerElement.clientWidth);
      const next = {
        width: isIntrinsic
          ? contentElement.offsetWidth
          : innerElement.scrollWidth,
        height: innerElement.scrollHeight,
      };
      setContent((current) => (sameSize(current, next) ? current : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(outerElement);
    observer.observe(contentElement);
    return () => observer.disconnect();
  }, [isIntrinsic]);

  const isMeasured = available > 0 && content.width > 0;
  const layoutWidth = zoom === 'fit' ? available : available / zoom;
  useLayoutEffect(() => {
    if (available > 0) {
      onLayoutWidth?.(Math.round(layoutWidth));
    }
  }, [available, layoutWidth, onLayoutWidth]);
  const scale = isMeasured ? scaleFor(zoom, available, content, maxHeight) : 1;
  const width = isIntrinsic
    ? content.width
    : Math.max(content.width, layoutWidth);

  // At `fit` the content is scaled to the width it reports, so the only
  // overflow is the frame between a resize and the remeasure that follows it,
  // where a scrollbar would flash in and out. `clip`, unlike `hidden`, does not
  // make this a scroll container, so it never scrolls or shrinks vertically.
  return (
    <div
      ref={outer}
      css={css`
        ${painted ? '' : background};
        overflow-x: ${zoom === 'fit' ? 'clip' : 'auto'};
        overflow-y: ${zoom === 'fit' ? 'clip' : 'auto'};
        overflow-clip-margin: 16px;
      `}>
      <div
        css={
          isMeasured
            ? css`
                position: relative;
                overflow: hidden;
                margin-inline: auto;
                width: ${width * scale}px;
                height: ${content.height * scale}px;
                ${frame};
              `
            : undefined
        }>
        <div
          ref={inner}
          css={
            isMeasured
              ? css`
                  position: absolute;
                  top: 0;
                  left: 0;
                  width: ${layoutWidth}px;
                  transform: scale(${scale});
                  transform-origin: 0 0;
                `
              : undefined
          }>
          <div
            ref={contentBox}
            css={
              isIntrinsic
                ? css`
                    width: fit-content;
                  `
                : contentBoxStyles
            }>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
