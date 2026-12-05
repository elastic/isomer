/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SlackActionElement,
  SlackBlock,
  SlackDataTableBlock,
  SlackOptionObject,
  SlackRichTextBlock,
  SlackRichTextBlockElement,
  SlackSectionAccessory,
} from './blocks';
import { SLACK_LIMITS } from './blocks';
import { dataVisualizationProblems } from './data_visualization';
import { slackPlacementOf } from './fallback';
import {
  fieldLimitProblems,
  overCharLimit,
  overCount,
  RICH_TEXT_ELEMENT_LIMIT,
  SLACK_FIELD_LIMITS,
} from './field_limits';
import {
  isClashingLayoutRow,
  isLayoutChildType,
  slackBlockWeight,
} from './layout';
import { richTextElementText, tableCharCount } from './rich_text';
import { isModeledSlackBlockType, isUnmodeledSlackBlock } from './unmodeled';

const list = <T>(value: readonly T[] | undefined): readonly T[] => value ?? [];

const empty = (where: string, count: number): string[] =>
  count === 0 ? [`${where} is empty; Slack requires at least 1.`] : [];

const {
  actions,
  container,
  context,
  dataTable,
  header,
  image,
  imageElement,
  layout,
  layoutRow,
  option,
  optionGroup,
  section,
  table,
  video,
} = SLACK_FIELD_LIMITS;

const optionsProblems = (
  where: string,
  options: readonly SlackOptionObject[] | undefined
): string[] =>
  list(options).flatMap((entry, index) =>
    fieldLimitProblems(`${where} options[${index}]`, entry, option)
  );

const controlProblems = (
  where: string,
  element: SlackActionElement
): string[] => {
  switch (element.type) {
    case 'button':
      return fieldLimitProblems(where, element, SLACK_FIELD_LIMITS.button);
    case 'overflow':
      return [
        ...fieldLimitProblems(where, element, SLACK_FIELD_LIMITS.overflow),
        ...optionsProblems(where, element.options),
      ];
    case 'radio_buttons':
      return [
        ...fieldLimitProblems(where, element, SLACK_FIELD_LIMITS.radio_buttons),
        ...optionsProblems(where, element.options),
      ];
    case 'checkboxes':
      return [
        ...fieldLimitProblems(where, element, SLACK_FIELD_LIMITS.checkboxes),
        ...optionsProblems(where, element.options),
      ];
    case 'static_select':
    case 'multi_static_select':
      return [
        ...fieldLimitProblems(where, element, SLACK_FIELD_LIMITS[element.type]),
        ...optionsProblems(where, element.options),
        ...list(element.option_groups).flatMap((group, index) => {
          const groupWhere = `${where} option_groups[${index}]`;
          return [
            ...fieldLimitProblems(groupWhere, group, optionGroup),
            ...optionsProblems(groupWhere, group.options),
          ];
        }),
      ];
    default:
      return [];
  }
};

const accessoryProblems = (
  where: string,
  accessory: SlackSectionAccessory
): string[] =>
  accessory.type === 'image'
    ? fieldLimitProblems(where, accessory, imageElement)
    : controlProblems(where, accessory);

const richTextProblems = (
  where: string,
  element: SlackRichTextBlockElement,
  topLevel: boolean
): string[] => {
  if (element.type === 'rich_text_list') {
    return overCount(
      `${where} indent`,
      element.indent ?? 0,
      SLACK_LIMITS.richTextListMaxIndent
    );
  }
  return topLevel
    ? overCharLimit(
        `${where} text`,
        richTextElementText(element),
        SLACK_LIMITS[RICH_TEXT_ELEMENT_LIMIT]
      )
    : [];
};

/** Only a top-level element has a text limit; list items and table cells count toward the message's budgets alone. */
const richTextBlockProblems = (
  where: string,
  { elements }: SlackRichTextBlock,
  topLevel: boolean
): string[] =>
  list(elements).flatMap((element, elementIndex) =>
    richTextProblems(`${where} elements[${elementIndex}]`, element, topLevel)
  );

interface LocatedBlock {
  where: string;
  block: SlackBlock;
  /** Containers and layouts around the block. */
  depth: number;
}

const locatedIn = (
  blocks: readonly SlackBlock[],
  at: (index: number) => string,
  depth: number
): LocatedBlock[] =>
  blocks.flatMap((block, index) => {
    const where = `${at(index)} (${block.type})`;
    return [{ where, block, depth }, ...nestedIn(where, block, depth + 1)];
  });

const nestedIn = (
  where: string,
  block: SlackBlock,
  depth: number
): LocatedBlock[] => {
  switch (block.type) {
    case 'container':
      return locatedIn(
        list(block.child_blocks),
        (index) => `${where} child_blocks[${index}]`,
        depth
      );
    case 'layout':
      return list(block.rows).flatMap(({ items }, rowIndex) =>
        locatedIn(
          list(items).map(({ block: child }) => child),
          (index) => `${where} rows[${rowIndex}] items[${index}]`,
          depth
        )
      );
    default:
      return [];
  }
};

/** Every block in the message, each followed by the blocks nested in it, with the path a problem names. */
const located = (blocks: readonly SlackBlock[]): LocatedBlock[] =>
  locatedIn(blocks, (index) => `blocks[${index}]`, 0);

const depthProblems = ({ where, block, depth }: LocatedBlock): string[] =>
  (block.type === 'container' || block.type === 'layout') && depth >= 2
    ? [
        `${where} is nested ${depth} levels inside containers and layouts; Slack allows 1.`,
      ]
    : [];

const blockProblems = ({ where, block }: LocatedBlock): string[] => {
  switch (block.type) {
    case 'layout': {
      const rows = list(block.rows);
      return [
        ...fieldLimitProblems(where, block, layout),
        ...empty(`${where} rows`, rows.length),
        ...rows.flatMap((row, rowIndex) => {
          const rowWhere = `${where} rows[${rowIndex}]`;
          const items = list(row.items);
          return [
            ...fieldLimitProblems(rowWhere, row, layoutRow),
            ...empty(`${rowWhere} items`, items.length),
            ...items.flatMap(({ block: { type } }, itemIndex) =>
              isLayoutChildType(type)
                ? []
                : [
                    `${rowWhere} items[${itemIndex}] is a ${type} block; Slack does not accept one in a layout.`,
                  ]
            ),
            ...(isClashingLayoutRow(items.map(({ block: { type } }) => type))
              ? [
                  `${rowWhere} holds a data_table beside a carousel or data_visualization; Slack does not accept them in one row.`,
                ]
              : []),
          ];
        }),
      ];
    }
    case 'container': {
      const children = list(block.child_blocks);
      return [
        ...fieldLimitProblems(where, block, container),
        ...(block.icon
          ? fieldLimitProblems(`${where} icon`, block.icon, imageElement)
          : []),
        ...(block.rich_text_title
          ? richTextBlockProblems(
              `${where} rich_text_title`,
              block.rich_text_title,
              true
            )
          : []),
        ...empty(`${where} child_blocks`, children.length),
        ...children.flatMap((child, childIndex) =>
          (child.type as string) === 'container'
            ? [
                `${where} child_blocks[${childIndex}] is a container; Slack does not accept one inside another.`,
              ]
            : slackPlacementOf(child)?.topLevelOnly
              ? [
                  `${where} child_blocks[${childIndex}] is a ${child.type}; Slack does not accept one inside a container.`,
                ]
              : []
        ),
      ];
    }
    case 'header':
      return fieldLimitProblems(where, block, header);
    case 'section':
      return [
        ...fieldLimitProblems(where, block, section),
        ...(block.accessory
          ? accessoryProblems(`${where} accessory`, block.accessory)
          : []),
      ];
    case 'context':
      return [
        ...fieldLimitProblems(where, block, context),
        ...list(block.elements).flatMap((element, elementIndex) =>
          element.type === 'image'
            ? fieldLimitProblems(
                `${where} elements[${elementIndex}]`,
                element,
                imageElement
              )
            : []
        ),
      ];
    case 'actions':
      return [
        ...fieldLimitProblems(where, block, actions),
        ...list(block.elements).flatMap((element, elementIndex) =>
          controlProblems(`${where} elements[${elementIndex}]`, element)
        ),
      ];
    case 'image':
      return fieldLimitProblems(where, block, image);
    case 'video':
      return fieldLimitProblems(where, block, video);
    case 'rich_text':
      return richTextBlockProblems(where, block, true);
    case 'data_visualization':
      return dataVisualizationProblems(where, block);
    case 'table': {
      const rows = list(block.rows);
      return [
        ...fieldLimitProblems(where, block, table),
        ...empty(`${where} rows`, rows.length),
        ...rows.flatMap((row, rowIndex) => [
          ...overCount(
            `${where} rows[${rowIndex}] cells`,
            list(row).length,
            SLACK_LIMITS.tableColumns
          ),
          ...empty(`${where} rows[${rowIndex}] cells`, list(row).length),
          ...list(row).flatMap((cell, cellIndex) =>
            cell.type === 'rich_text'
              ? richTextBlockProblems(
                  `${where} rows[${rowIndex}][${cellIndex}]`,
                  cell,
                  false
                )
              : cell.type === 'raw_text'
                ? empty(
                    `${where} rows[${rowIndex}][${cellIndex}] text`,
                    cell.text.length
                  )
                : []
          ),
        ]),
      ];
    }
    case 'data_table':
      return dataTableProblems(where, block);
    default:
      return [];
  }
};

const outside = (
  where: string,
  value: number | undefined,
  min: number,
  max: number
): string[] =>
  value === undefined ||
  (Number.isInteger(value) && value >= min && value <= max)
    ? []
    : [
        `${where} is ${value}; Slack requires a whole number from ${min} to ${max}.`,
      ];

const dataTableProblems = (
  where: string,
  block: SlackDataTableBlock
): string[] => {
  const rows = list(block.rows);
  const width = list(rows[0]).length;
  return [
    ...fieldLimitProblems(where, block, dataTable),
    ...empty(`${where} caption`, (block.caption ?? '').length),
    ...(rows.length < 2
      ? [
          `${where} rows has ${rows.length}; Slack requires at least 2, the first the header.`,
        ]
      : []),
    ...overCount(
      `${where} rows[0] cells`,
      width,
      SLACK_LIMITS.dataTableColumns
    ),
    ...(rows.length > 0 ? empty(`${where} rows[0] cells`, width) : []),
    ...rows.flatMap((row, rowIndex) => {
      const cells = list(row);
      const rowWhere = `${where} rows[${rowIndex}]`;
      return [
        ...(rowIndex > 0 && cells.length !== width
          ? [
              `${rowWhere} has ${cells.length} cells and the header ${width}; Slack requires every row the same length.`,
            ]
          : []),
        ...cells.flatMap((cell, cellIndex) => {
          const cellWhere = `${rowWhere}[${cellIndex}]`;
          switch (cell.type) {
            case 'rich_text':
              return rowIndex === 0
                ? [
                    `${cellWhere} is rich_text; Slack does not accept it in the header.`,
                  ]
                : richTextBlockProblems(cellWhere, cell, false);
            case 'raw_text':
              return empty(`${cellWhere} text`, cell.text.length);
            case 'raw_number':
              return Number.isFinite(cell.value)
                ? []
                : [`${cellWhere} value is not a finite number.`];
            default:
              return [];
          }
        }),
      ];
    }),
    ...overCount(
      `${where} page_size`,
      block.page_size ?? 0,
      SLACK_LIMITS.dataTablePageSize
    ),
    ...((block.page_size ?? 1) < 1
      ? [`${where} page_size is ${block.page_size}; Slack requires at least 1.`]
      : []),
    ...(block.page_size === undefined || Number.isInteger(block.page_size)
      ? []
      : [
          `${where} page_size is ${block.page_size}; Slack requires a whole number.`,
        ]),
    ...outside(
      `${where} row_header_column_index`,
      block.row_header_column_index,
      0,
      width - 1
    ),
  ];
};

const overTableText = (length: number): string[] =>
  length > SLACK_LIMITS.tableCellCharsPerMessage
    ? [
        `The message's table cells have ${length} characters; Slack allows ${SLACK_LIMITS.tableCellCharsPerMessage}.`,
      ]
    : [];

const overDataTableText = (length: number): string[] =>
  length > SLACK_LIMITS.dataTableCellCharsPerMessage
    ? [
        `The message's data_table cells have ${length} characters; Slack allows ${SLACK_LIMITS.dataTableCellCharsPerMessage}.`,
      ]
    : [];

const tableTextLength = (
  blocks: readonly SlackBlock[],
  type: 'table' | 'data_table'
): number =>
  blocks.reduce(
    (total, block) =>
      block.type === type ? total + tableCharCount(block) : total,
    0
  );

/** Where `block` and its children break a Slack limit of their own, one message per problem. */
export const slackBlockProblems = (block: SlackBlock): string[] =>
  located([block]).flatMap(blockProblems);

const perMessageProblems = (blocks: readonly SlackBlock[]): string[] => {
  const counts = new Map<string, { count: number; max: number | undefined }>();
  for (const block of blocks) {
    const seen = counts.get(block.type);
    counts.set(block.type, {
      count: (seen?.count ?? 0) + 1,
      max: seen?.max ?? slackPlacementOf(block)?.perMessage,
    });
  }
  return [...counts].flatMap(([type, { count, max }]) =>
    max === undefined ? [] : overCount(`The message ${type} blocks`, count, max)
  );
};

const staleWrapperProblems = ({ where, block }: LocatedBlock): string[] => {
  const { type } = block;
  return isUnmodeledSlackBlock(block) && isModeledSlackBlockType(type)
    ? [
        `${where} is wrapped in \`unmodeledSlackBlock\`, but Isomer models \`${type}\` blocks: return it unwrapped so its limits are fitted.`,
      ]
    : [];
};

/** Each block type in `blocks`, nested blocks included, that Isomer does not model, once: {@link slackLimitProblems} cannot check those blocks. */
export const unmodeledSlackBlockTypes = (
  blocks: readonly SlackBlock[]
): string[] => [
  ...new Set(
    located(blocks)
      .map(({ block: { type } }): string => type)
      .filter((type) => !isModeledSlackBlockType(type))
  ),
];

/** Where a Slack message breaks `SLACK_LIMITS`, one message per problem; empty when Slack would accept it. */
export const slackLimitProblems = ({
  text,
  blocks,
}: {
  text: string;
  blocks: readonly SlackBlock[];
}): string[] => {
  const all = located(blocks);
  const nested = all.map(({ block }) => block);
  return [
    ...overCount(
      'The message blocks',
      blocks.reduce((total, block) => total + slackBlockWeight(block), 0),
      SLACK_LIMITS.blocksPerMessage
    ),
    ...overCharLimit('The fallback text', text, SLACK_LIMITS.fallbackTextChars),
    ...perMessageProblems(blocks),
    ...overTableText(tableTextLength(nested, 'table')),
    ...overDataTableText(tableTextLength(nested, 'data_table')),
    ...all.flatMap(blockProblems),
    ...all.flatMap(depthProblems),
    ...all.flatMap(staleWrapperProblems),
  ];
};
