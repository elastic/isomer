/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLACK_LIMITS,
  type SlackActionElement,
  type SlackBlock,
  type SlackButtonElement,
  type SlackContainerBlock,
  type SlackImageElement,
  type SlackLayoutBlock,
  type SlackLayoutFallbackBlock,
  type SlackMultiStaticSelectElement,
  type SlackOptionObject,
  type SlackStaticSelectElement,
} from './blocks';
import {
  containerWithChildren,
  isContainer,
  nestsLayoutOrContainer,
} from './container';
import { contextBlock } from './context_block';
import { fitDataVisualization } from './data_visualization';
import { slackStandInFor, topLevelOnlyStandIn } from './fallback';
import { fitFields, SLACK_FIELD_LIMITS, withinCharLimit } from './field_limits';
import { escapeMrkdwn } from './format';
import { shapeLayout, stableSlackBlocks } from './layout';
import { isLayout, listedLayout, mapLayoutItems } from './layout_shape';
import { slackBlockProblems } from './limit_problems';
import { fillEmptyCells, splitRichTextElement } from './rich_text';
import { splitBlockCounts } from './split_block_counts';
import { isUnmodeledSlackBlock } from './unmodeled';

const fitsImageUrl = (image: { image_url?: string }): boolean =>
  withinCharLimit(image.image_url, SLACK_FIELD_LIMITS.image.chars.image_url);

const fitImageElement = (image: SlackImageElement): SlackImageElement =>
  fitFields(image, SLACK_FIELD_LIMITS.imageElement);

const fitOption = (option: SlackOptionObject): SlackOptionObject =>
  fitFields(option, SLACK_FIELD_LIMITS.option);

const isSelect = (
  element: SlackActionElement
): element is SlackStaticSelectElement | SlackMultiStaticSelectElement =>
  element.type === 'static_select' || element.type === 'multi_static_select';

const fitControl = (element: SlackActionElement): SlackActionElement => {
  if (element.type === 'button') {
    return fitFields(element, SLACK_FIELD_LIMITS.button);
  }
  const menu = fitMenuFields(element);
  const maxOptions = SLACK_LIMITS[SLACK_FIELD_LIMITS[menu.type].counts.options];
  if (menu.options) {
    menu.options = menu.options.slice(0, maxOptions).map(fitOption);
  }
  if (isSelect(menu) && menu.option_groups) {
    const { optionGroup } = SLACK_FIELD_LIMITS;
    menu.option_groups = menu.option_groups
      .slice(
        0,
        SLACK_LIMITS[SLACK_FIELD_LIMITS[menu.type].counts.option_groups]
      )
      .map((group) => {
        const fitted = fitFields(group, optionGroup);
        return {
          ...fitted,
          options: fitted.options
            .slice(0, SLACK_LIMITS[optionGroup.counts.options])
            .map(fitOption),
        };
      });
  }
  // Slack requires an initial option to equal one it emits, so each is
  // replaced by the emitted option of the same value, or dropped.
  const emitted = new Map(
    [
      ...(menu.options ?? []),
      ...((isSelect(menu) && menu.option_groups) || []).flatMap(
        ({ options }) => options
      ),
    ].map((option) => [option.value, option])
  );
  if ('initial_option' in menu && menu.initial_option) {
    const match = emitted.get(fitOption(menu.initial_option).value);
    if (match) {
      menu.initial_option = match;
    } else {
      delete menu.initial_option;
    }
  }
  if ('initial_options' in menu && menu.initial_options) {
    const matches = menu.initial_options.flatMap((option) => {
      const match = emitted.get(fitOption(option).value);
      return match ? [match] : [];
    });
    if (matches.length > 0) {
      menu.initial_options = matches;
    } else {
      delete menu.initial_options;
    }
  }
  return menu;
};

const fitMenuFields = (
  menu: Exclude<SlackActionElement, SlackButtonElement>
): Exclude<SlackActionElement, SlackButtonElement> => {
  switch (menu.type) {
    case 'overflow':
      return fitFields(menu, SLACK_FIELD_LIMITS.overflow);
    case 'radio_buttons':
      return fitFields(menu, SLACK_FIELD_LIMITS.radio_buttons);
    case 'checkboxes':
      return fitFields(menu, SLACK_FIELD_LIMITS.checkboxes);
    case 'static_select':
      return fitFields(menu, SLACK_FIELD_LIMITS.static_select);
    case 'multi_static_select':
      return fitFields(menu, SLACK_FIELD_LIMITS.multi_static_select);
  }
};

// An image whose URL Slack would reject leaves its alt text.
const fitImageUrls = (block: SlackBlock): SlackBlock[] => {
  switch (block.type) {
    case 'image':
      return fitsImageUrl(block)
        ? [block]
        : block.alt_text
          ? [contextBlock([escapeMrkdwn(block.alt_text)])]
          : [];
    case 'context':
      return [
        {
          ...block,
          elements: block.elements.flatMap((element) =>
            element.type !== 'image' || fitsImageUrl(element)
              ? [element]
              : element.alt_text
                ? [{ type: 'mrkdwn', text: escapeMrkdwn(element.alt_text) }]
                : []
          ),
        },
      ];
    case 'section': {
      if (block.accessory?.type !== 'image' || fitsImageUrl(block.accessory)) {
        return [block];
      }
      const { accessory, ...rest } = block;
      return accessory.alt_text
        ? [rest, contextBlock([escapeMrkdwn(accessory.alt_text)])]
        : [rest];
    }
    default:
      return [block];
  }
};

/** `block` fitted to Slack's limits, or its stand-in fitted when it carries one and fitting cannot meet them. */
export const fitBlock = (block: SlackBlock): SlackBlock[] => {
  if (isUnmodeledSlackBlock(block)) {
    return [block];
  }
  const fitted = fitModeledBlock(block);
  const standIn = slackStandInFor(block);
  return standIn && fitted.some((entry) => slackBlockProblems(entry).length > 0)
    ? standIn.flatMap(fitBlock)
    : fitted;
};

const fitModeledBlock = (block: SlackBlock): SlackBlock[] => {
  switch (block.type) {
    case 'container':
      return fitContainer(block);
    case 'data_visualization':
      return [fitDataVisualization(block)];
    case 'data_table':
      return [fillEmptyCells(block)];
    case 'layout':
      return fitLayout(block);
    default:
      return fitImageUrls(block).map(fitBlockText);
  }
};

const fitContainer = (container: SlackContainerBlock): SlackBlock[] => {
  const { rich_text_title, icon, child_blocks } = container;
  const fitted: SlackContainerBlock = {
    ...fitFields(container, SLACK_FIELD_LIMITS.container),
    ...(rich_text_title && {
      rich_text_title: {
        ...rich_text_title,
        elements: rich_text_title.elements.flatMap(splitRichTextElement),
      },
    }),
  };
  if (icon && fitsImageUrl(icon)) {
    fitted.icon = fitImageElement(icon);
  } else {
    delete fitted.icon;
  }
  return containerWithChildren(fitted, child_blocks.flatMap(fitChild));
};

/** A layout's `fallback` as Slack holds it: stable blocks, fitted, through `tables`, and split to their counts. */
export const fitLayoutFallback = (
  blocks: readonly SlackBlock[],
  tables: (block: SlackBlock) => SlackBlock[] = (block) => [block]
): SlackLayoutFallbackBlock[] =>
  blocks
    .flatMap(stableSlackBlocks)
    .flatMap(fitBlock)
    .flatMap(tables)
    .flatMap(splitBlockCounts)
    .flatMap(stableSlackBlocks);

// Each item fits to one block, or the layout is listed; then its rows are
// shaped to Slack's rules.
const fitLayout = (layout: SlackLayoutBlock): SlackBlock[] => {
  const fitted = fitFields(layout, SLACK_FIELD_LIMITS.layout);
  if (layout.fallback) {
    fitted.fallback = fitLayoutFallback(layout.fallback);
  }
  return mapLayoutItems(fitted, fitItem).flatMap((block) =>
    isLayout(block) ? shapeLayout(block) : [block]
  );
};

// An item is fitted and split as a top-level block would be, so the later
// steps leave it one block. A layout in it, or two levels down, is listed.
const fitItem = (block: SlackBlock): SlackBlock[] => {
  if (isLayout(block)) {
    return listedLayout(block).flatMap(fitItem);
  }
  const unnested =
    isContainer(block) && nestsLayoutOrContainer(block)
      ? containerWithChildren(
          block,
          block.child_blocks.flatMap((child) =>
            isLayout(child) ? listedLayout(child) : [child]
          )
        )
      : [block];
  return unnested.flatMap(fitBlock).flatMap(splitBlockCounts);
};

// A top-level-only block stands down before fitting, and again if fitting
// swaps one in, so every stand-in is fitted like any other child.
const fitChild = (block: SlackBlock): SlackBlock[] => {
  const standIn = topLevelOnlyStandIn(block);
  return standIn
    ? standIn.flatMap(fitChild)
    : fitBlock(block).flatMap((entry) => {
        const swapped = topLevelOnlyStandIn(entry);
        return swapped ? swapped.flatMap(fitChild) : [entry];
      });
};

// Pack renderers build their own blocks, and one overlong text makes Slack
// reject the whole message.
const fitBlockText = (block: SlackBlock): SlackBlock => {
  switch (block.type) {
    case 'header':
      return fitFields(block, SLACK_FIELD_LIMITS.header);
    case 'section':
      return {
        ...fitFields(block, SLACK_FIELD_LIMITS.section),
        ...(block.accessory && {
          accessory:
            block.accessory.type === 'image'
              ? fitImageElement(block.accessory)
              : fitControl(block.accessory),
        }),
      };
    case 'rich_text':
      return {
        ...block,
        elements: block.elements.flatMap(splitRichTextElement),
      };
    case 'context':
      return fitFields(
        {
          ...block,
          elements: block.elements.map((element) =>
            element.type === 'image' ? fitImageElement(element) : element
          ),
        },
        SLACK_FIELD_LIMITS.context
      );
    case 'image':
      return fitFields(block, SLACK_FIELD_LIMITS.image);
    case 'video':
      return fitFields(block, SLACK_FIELD_LIMITS.video);
    case 'actions':
      return { ...block, elements: block.elements.map(fitControl) };
    default:
      return block;
  }
};
