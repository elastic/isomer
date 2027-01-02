/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Fragment, type ReactNode } from 'react';
import { layoutRoom, nodeAnchor } from '@elastic/isomer-sdk';

import { cls } from '../../render/cls';
import type { SlideReactEnv } from '../../render/context';
import { marksReact } from '../../render/marks';
import { ToneCue } from '../../render/tone_cue';
import { slideDistillery } from '../../theme/distillery';
import {
  connectorModule,
  layoutModule,
  tonesModule,
} from '../../theme/modules';
import { slideLayout, withLayout } from '../layout';

import { paneLayouts, splitPanes } from './pane_layout';
import { splitModule } from './styles';
import type { SlideSplitLayoutNode, SplitPane } from './types';

const { label: connectorLabel } = slideDistillery.tokens.connector;

const Pane = ({
  pane: { label, tone, items },
  context,
  itemContext,
  scope,
}: {
  pane: SplitPane;
  context: SlideReactEnv['context'];
  itemContext: SlideReactEnv['context'];
  scope: SlideReactEnv['scope'];
}): ReactNode => {
  const { handles: split } = splitModule;
  return (
    <div {...layoutRoom(context)} className={cls(context, split.column)}>
      {label ? (
        <h2
          className={cls(
            context,
            split.label,
            tone ? tonesModule.handles.tone[tone] : undefined,
            tone ? split.tonedLabel : split.plainLabel
          )}>
          <ToneCue {...{ tone, context }} />
          {label}
        </h2>
      ) : null}
      <div className={cls(context, split.items)}>
        {items.map((node, index) => (
          <Fragment key={index}>
            {scope.renderReact(node, itemContext)}
          </Fragment>
        ))}
      </div>
    </div>
  );
};

/** React renderer for {@link SlideSplitLayoutNode}. */
export const react = (
  node: SlideSplitLayoutNode,
  { context, scope }: SlideReactEnv
): ReactNode => {
  const { divider = 'gap', footnote, ratio = 'even', type } = node;
  const [left, right] = splitPanes(node);
  const { handles: split } = splitModule;
  const { handles: connector } = connectorModule;
  const [leftLayout, rightLayout] = paneLayouts(slideLayout(context), node);
  return (
    <div
      {...nodeAnchor(context, { type })}
      className={cls(context, layoutModule.handles.fill)}>
      <div
        className={cls(
          context,
          split.grid,
          split.ratio[ratio],
          split.divider[divider]
        )}>
        <Pane
          pane={left}
          itemContext={withLayout(context, leftLayout)}
          {...{ context, scope }}
        />
        {divider === 'rule' ? (
          <div aria-hidden className={cls(context, split.rule)} />
        ) : divider === 'hairline' ? (
          <div aria-hidden className={cls(context, split.hairline)} />
        ) : divider === 'arrow' ? (
          <div
            role="img"
            aria-label={connectorLabel.value}
            className={cls(
              context,
              split.arrow,
              connector.across,
              connector.primary
            )}>
            <div className={cls(context, connector.railAcross)} />
            <div className={cls(context, connector.headRight)} />
          </div>
        ) : (
          <div aria-hidden />
        )}
        <Pane
          pane={right}
          itemContext={withLayout(context, rightLayout)}
          {...{ context, scope }}
        />
      </div>
      {footnote ? (
        <p className={cls(context, split.footnote)}>
          {marksReact(footnote, context)}
        </p>
      ) : null}
    </div>
  );
};
