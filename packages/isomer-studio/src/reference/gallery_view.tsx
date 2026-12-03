/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { Composition } from '@elastic/isomer-sdk';
import { css } from '@emotion/react';

import { formatRoute } from '../chrome/route';
import type { PrimitiveDoc } from '../model/describe_runtime';
import { useStudio } from '../studio_context';
import { ReactSurface, useReactPreviewLabel } from '../surfaces/react_surface';
import { ScaledPreview } from '../surfaces/scaled_preview';

import {
  CONTENT_BASIS,
  OnThisPage,
  PAGE_WIDTH,
  TOC_GAP,
  useActiveEntry,
} from './on_this_page';

/** Columns in the gallery grid. That many previews mount immediately. */
export const GALLERY_COLUMNS = 3;

/** How far from the scrolling page's edge a preview stays mounted. */
const PREVIEW_ROOT_MARGIN = '600px';

/** 16:9 matches a 1920×1080 slide, so later rows stay outside the first paint. */
const previewWell = css`
  aspect-ratio: 16 / 9;
`;

const DeferredPreview = ({
  eager,
  children,
}: {
  eager: boolean;
  children: ReactNode;
}) => {
  const host = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const shown = eager || near;
  const wasShown = useRef(shown);
  wasShown.current = shown;
  // The last mounted preview's width over its height, so its placeholder keeps that shape at any width.
  const [ratio, setRatio] = useState<number>();

  useEffect(() => {
    host.current?.setAttribute('inert', '');
  }, []);

  useEffect(() => {
    const element = host.current;
    if (eager || !element) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) {
          return;
        }
        const { offsetWidth, offsetHeight } = element;
        if (!entry.isIntersecting && wasShown.current && offsetHeight > 0) {
          setRatio(offsetWidth / offsetHeight);
        }
        setNear(entry.isIntersecting);
      },
      { root: element.closest('main'), rootMargin: PREVIEW_ROOT_MARGIN }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [eager]);

  return (
    <div ref={host} aria-hidden={true}>
      {/* At least a slide's 16:9, so a slide's preview mounts without a shift; a taller one grows it, a shorter one leaves space below. */}
      <div
        css={previewWell}
        style={!shown && ratio ? { aspectRatio: ratio } : {}}>
        {shown ? children : null}
      </div>
    </div>
  );
};

const ExampleTile = ({
  doc: { label },
  name,
  composition,
  devHref,
  eager,
}: {
  doc: PrimitiveDoc;
  name: string;
  composition: Composition;
  devHref: string;
  eager: boolean;
}) => (
  <EuiPanel hasBorder hasShadow={false} paddingSize="m">
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem>
        <EuiText size="s">
          <strong>{label}</strong> · {name}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="s"
          iconType="code"
          href={devHref}
          aria-label={`Open ${label} ${name} in Workbench`}>
          Workbench
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
    <EuiSpacer size="s" />
    <DeferredPreview {...{ eager }}>
      <ScaledPreview>
        <ReactSurface {...{ composition }} />
      </ScaledPreview>
    </DeferredPreview>
  </EuiPanel>
);

/** The id of a group's heading, which `#/docs/gallery/<group>` scrolls to. */
export const galleryGroupId = (title: string): string =>
  `isomer-studio-gallery-${encodeURIComponent(title)}`;

/** Every example of every primitive on the React surface, by group, beside an "On this page" gutter; `group` scrolls to that group. */
export const GalleryView = ({ group }: { group?: string | undefined }) => {
  const { euiTheme } = useEuiTheme();
  const {
    docs: { primitives, groups },
    compose,
  } = useStudio();
  const previewLabel = useReactPreviewLabel();

  const compositions = useMemo(
    () =>
      new Map(
        primitives.map(({ type, examples }) => [
          type,
          examples.map(({ node }) => compose([node])),
        ])
      ),
    [primitives, compose]
  );

  useEffect(() => {
    if (group === undefined) {
      return;
    }
    document
      .getElementById(galleryGroupId(group))
      ?.scrollIntoView({ block: 'start' });
  }, [group]);

  const entries = useMemo(
    () => groups.map(({ title }) => ({ id: galleryGroupId(title), title })),
    [groups]
  );
  const ids = useMemo(() => entries.map(({ id }) => id), [entries]);
  const [active, setActive] = useActiveEntry(ids, '');

  let rendered = 0;

  return (
    <div
      css={css`
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        gap: ${TOC_GAP}px;
        max-width: ${PAGE_WIDTH}px;
        margin-inline: auto;
        padding: ${euiTheme.size.xl} ${euiTheme.size.xxl} ${euiTheme.size.xxxxl};
      `}>
      <OnThisPage {...{ entries, active }} onSelect={setActive} />
      <div
        css={css`
          flex: 1 1 ${CONTENT_BASIS}px;
          display: flex;
          flex-direction: column;
          gap: ${euiTheme.size.l};
          min-width: 0;
        `}>
        <div>
          <EuiTitle size="l">
            <h1>Gallery</h1>
          </EuiTitle>
          <EuiText size="s" color="subdued">
            <p>Rendered with {previewLabel}.</p>
          </EuiText>
        </div>
        {groups.map(({ title, types }) => (
          <section
            key={title}
            id={galleryGroupId(title)}
            aria-label={title}
            css={css`
              display: flex;
              flex-direction: column;
              gap: ${euiTheme.size.m};
              scroll-margin-top: ${euiTheme.size.l};
            `}>
            <EuiTitle size="s">
              <h2>{title}</h2>
            </EuiTitle>
            <EuiFlexGrid columns={GALLERY_COLUMNS} gutterSize="m">
              {types.flatMap((type) => {
                const doc = primitives.find(
                  (candidate) => candidate.type === type
                );
                return doc
                  ? doc.examples.map(({ name }, index) => {
                      const eager = rendered < GALLERY_COLUMNS;
                      rendered += 1;
                      return (
                        <ExampleTile
                          key={`${type}/${index}`}
                          {...{ doc, name, eager }}
                          composition={
                            compositions.get(type)?.[index] ?? compose([])
                          }
                          devHref={formatRoute({
                            mode: 'dev',
                            page: type,
                            example: index,
                          })}
                        />
                      );
                    })
                  : [];
              })}
            </EuiFlexGrid>
          </section>
        ))}
      </div>
    </div>
  );
};
