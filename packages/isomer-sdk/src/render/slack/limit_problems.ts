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
import { slackBlockRule } from './fallback';
import {
  empty,
  fieldLimitProblems,
  overCharLimit,
  overCount,
  RICH_TEXT_ELEMENT_LIMIT,
  SLACK_FIELD_LIMITS,
} from './field_limits';
import {
  chartHasRoom,
  isStableSlackBlock,
  isWideSlackBlock,
  slackBlockWeight,
} from './layout';
import { richTextElementText, tableCharCount } from './rich_text';
import { isModeledSlackBlockType, isUnmodeledSlackBlock } from './unmodeled';

const list = <T>(value: readonly T[] | undefined): readonly T[] => value ?? [];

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
}

/** Every block in the message, each followed by the blocks nested in it, a layout's `fallback` last, with the path a problem names. */
const located = (blocks: readonly SlackBlock[], prefix = ''): LocatedBlock[] =>
  blocks.flatMap((block, index) =>
    locatedAt(block, `${prefix}blocks[${index}] (${block?.type})`)
  );

const locatedAt = (block: SlackBlock, where: string): LocatedBlock[] => {
  const at = (child: SlackBlock, path: string) =>
    locatedAt(child, `${where} ${path} (${child?.type})`);
  if (block?.type === 'container') {
    return [
      { where, block },
      ...list(block.child_blocks).flatMap((child, index) =>
        at(child, `child_blocks[${index}]`)
      ),
    ];
  }
  if (block?.type === 'layout') {
    return [
      { where, block },
      ...list(block.rows).flatMap((row, rowIndex) =>
        list(row?.items).flatMap((item, itemIndex) =>
          item?.block
            ? at(item.block, `rows[${rowIndex}] items[${itemIndex}]`)
            : []
        )
      ),
      ...list(block.fallback).flatMap((entry, index) =>
        at(entry, `fallback[${index}]`)
      ),
    ];
  }
  return [{ where, block }];
};

const NESTING =
  'Slack accepts a container and a layout nested in each other two levels deep at most.';

const nestsLayoutOrContainer = (block: SlackBlock): boolean =>
  (block.type === 'container'
    ? list(block.child_blocks)
    : block.type === 'layout'
      ? list(block.rows).flatMap((row) =>
          list(row?.items).map((item) => item?.block)
        )
      : []
  ).some((child) => child?.type === 'container' || child?.type === 'layout');

const layoutProblems = (
  where: string,
  block: Extract<SlackBlock, { type: 'layout' }>
): string[] => {
  const rows = list(block.rows);
  return [
    ...fieldLimitProblems(where, block, layout),
    ...empty(`${where} rows`, rows.length),
    ...rows.flatMap((row, rowIndex) => {
      const rowWhere = `${where} rows[${rowIndex}]`;
      const items = list(row?.items);
      const blocks = items.map((item) => item?.block).filter(Boolean);
      return [
        ...fieldLimitProblems(rowWhere, { items: [...items] }, layoutRow),
        ...empty(`${rowWhere} items`, items.length),
        ...(blocks.filter(isWideSlackBlock).length > 1
          ? [
              `${rowWhere} holds more than one carousel, data_table or data_visualization; Slack accepts one per row.`,
            ]
          : []),
        ...(chartHasRoom(items.filter((item) => item?.block))
          ? []
          : [
              `${rowWhere} gives its data_visualization half its width or less; Slack requires more than half.`,
            ]),
        ...items.flatMap((item, itemIndex) => {
          const itemWhere = `${rowWhere} items[${itemIndex}]`;
          const child = item?.block;
          if (!child) {
            return [`${itemWhere} has no block; Slack requires one.`];
          }
          if ((child.type as string) === 'layout') {
            return [
              `${itemWhere} is a layout; Slack does not accept one inside another.`,
            ];
          }
          return child.type === 'container' && nestsLayoutOrContainer(child)
            ? [`${itemWhere} nests too deep. ${NESTING}`]
            : [];
        }),
      ];
    }),
    ...list(block.fallback).flatMap((entry, index) =>
      isStableSlackBlock(entry)
        ? []
        : [
            `${where} fallback[${index}] is a ${entry?.type}; Slack accepts only context, divider, header, image, rich_text, section, table and video there.`,
          ]
    ),
  ];
};

const blockProblems = ({ where, block }: LocatedBlock): string[] => {
  switch (block.type) {
    case 'container': {
      const children = list(block.child_blocks);
      return [
        ...fieldLimitProblems(where, block, container),
        ...(block.title && !block.rich_text_title
          ? empty(`${where} title`, block.title.text.trim().length)
          : []),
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
          child.type === 'layout' && nestsLayoutOrContainer(child)
            ? [
                `${where} child_blocks[${childIndex}] nests too deep. ${NESTING}`,
              ]
            : (child.type as string) === 'container'
              ? [
                  `${where} child_blocks[${childIndex}] is a container; Slack does not accept one inside another.`,
                ]
              : slackBlockRule(child.type)?.topLevelOnly
                ? [
                    `${where} child_blocks[${childIndex}] is a ${child.type}; Slack does not accept one inside a container.`,
                  ]
                : []
        ),
      ];
    }
    case 'layout':
      return isUnmodeledSlackBlock(block) ? [] : layoutProblems(where, block);
    case 'header':
      return [
        ...fieldLimitProblems(where, block, header),
        ...empty(`${where} text`, block.text.text.trim().length),
      ];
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
      // A wrapped block may not have the modeled shape; the stale-wrapper
      // problem reports it instead.
      return isUnmodeledSlackBlock(block)
        ? []
        : dataVisualizationProblems(where, block);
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
      return isUnmodeledSlackBlock(block)
        ? []
        : dataTableProblems(where, block);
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
      max: seen?.max ?? slackBlockRule(block.type)?.perMessage,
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

/** Each block type in `blocks`, a container's children included, that Isomer does not model, once: {@link slackLimitProblems} cannot check those blocks. */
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
      blocks.reduce((sum, block) => sum + slackBlockWeight(block), 0),
      SLACK_LIMITS.blocksPerMessage
    ),
    ...overCharLimit('The fallback text', text, SLACK_LIMITS.fallbackTextChars),
    ...perMessageProblems(nested),
    ...overTableText(tableTextLength(nested, 'table')),
    ...overDataTableText(tableTextLength(nested, 'data_table')),
    ...all.flatMap(blockProblems),
    ...all.flatMap(staleWrapperProblems),
  ];
};
