/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Slack surface output types for SurfaceMap. Not wire format.
//
// Message-surface Block Kit only (channel/DM posts). Field names and shapes
// match Slack's JSON so output can go to `chat.postMessage`. Fields are
// commented only where this subset departs from the published contract, or
// where Slack's behavior is not evident from the name.
//
// References:
//   https://api.slack.com/reference/block-kit/blocks
//   https://api.slack.com/reference/block-kit/composition-objects
//   https://api.slack.com/reference/block-kit/block-elements

export interface SlackPlainTextObject {
  type: 'plain_text';
  text: string;
  emoji?: boolean;
}

export interface SlackMrkdwnTextObject {
  type: 'mrkdwn';
  text: string;
  /** When true, Slack skips auto-linking URLs, channels, and users. Defaults to false. */
  verbatim?: boolean;
}

export type SlackTextObject = SlackPlainTextObject | SlackMrkdwnTextObject;

export type SlackHeaderLevel = 1 | 2 | 3 | 4;

export interface SlackHeaderBlock {
  type: 'header';
  block_id?: string;
  text: SlackPlainTextObject;
  /** H1–H4 sizing. Accepted on message, modal, and Home tab surfaces. */
  level?: SlackHeaderLevel;
}

export interface SlackSectionBlock {
  type: 'section';
  block_id?: string;
  text?: SlackTextObject;
  fields?: SlackMrkdwnTextObject[];
  accessory?: SlackSectionAccessory;
}

export interface SlackDividerBlock {
  type: 'divider';
  block_id?: string;
}

/**
 * Inline image used inside `context` blocks and as a `section` accessory.
 * Distinct from the block-level {@link SlackImageBlock}.
 */
export interface SlackImageElement {
  type: 'image';
  image_url: string;
  alt_text: string;
}

export interface SlackContextBlock {
  type: 'context';
  block_id?: string;
  elements: Array<SlackTextObject | SlackImageElement>;
}

export interface SlackButtonElement {
  type: 'button';
  text: SlackPlainTextObject;
  url?: string;
  value?: string;
  action_id?: string;
  style?: 'primary' | 'danger';
}

/**
 * Reference to a file already uploaded to Slack.
 *
 * `id` and `url` are Slack's published fields. `ref` is not: a render cannot
 * upload, so it emits a placeholder the host swaps for Slack's file id once
 * the upload lands. See `SlackAssetCollector`.
 */
export interface SlackFileReference {
  id?: string;
  url?: string;
  ref?: string;
}

/**
 * Block-level image. `image_url` requires a publicly hosted URL; `slack_file`
 * references a file uploaded to Slack first, which is the only VPN-safe path.
 */
export interface SlackImageBlock {
  type: 'image';
  block_id?: string;
  alt_text: string;
  image_url?: string;
  slack_file?: SlackFileReference;
  title?: SlackPlainTextObject;
}

/** `video` block, matching Slack's JSON contract exactly. */
export interface SlackVideoBlock {
  type: 'video';
  block_id?: string;
  title: SlackPlainTextObject;
  title_url?: string;
  video_url: string;
  thumbnail_url: string;
  alt_text: string;
  description?: SlackPlainTextObject;
  author_name?: string;
  provider_name?: string;
  provider_icon_url?: string;
}

export interface SlackRichTextStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
}

export interface SlackRichTextText {
  type: 'text';
  text: string;
  style?: SlackRichTextStyle;
}

export interface SlackRichTextLink {
  type: 'link';
  url: string;
  text?: string;
  style?: SlackRichTextStyle;
}

export type SlackTagColor =
  | 'gray'
  | 'brown'
  | 'purple'
  | 'indigo'
  | 'blue'
  | 'green'
  | 'yellow'
  | 'orange'
  | 'red';

export interface SlackRichTextTag {
  type: 'tag';
  text: string;
  color?: SlackTagColor;
  style?: SlackRichTextStyle;
}

export type SlackRichTextInline =
  SlackRichTextText | SlackRichTextLink | SlackRichTextTag;

export interface SlackRichTextSection {
  type: 'rich_text_section';
  elements: SlackRichTextInline[];
}

export interface SlackRichTextList {
  type: 'rich_text_list';
  style: 'bullet' | 'ordered';
  indent?: number;
  /** Added to an ordered list's first number, which is otherwise 1. */
  offset?: number;
  border?: number;
  elements: SlackRichTextSection[];
}

export interface SlackRichTextPreformatted {
  type: 'rich_text_preformatted';
  border?: number;
  elements: SlackRichTextInline[];
}

export interface SlackRichTextQuote {
  type: 'rich_text_quote';
  border?: number;
  elements: SlackRichTextInline[];
}

export type SlackRichTextBlockElement =
  | SlackRichTextSection
  | SlackRichTextList
  | SlackRichTextPreformatted
  | SlackRichTextQuote;

export interface SlackRichTextBlock {
  type: 'rich_text';
  block_id?: string;
  elements: SlackRichTextBlockElement[];
}

/** The option shape shared by every menu, select, checkbox, and radio element. */
export interface SlackOptionObject {
  text: SlackTextObject;
  value: string;
  description?: SlackPlainTextObject;
  /** Only honored inside an `overflow` element. */
  url?: string;
}

export interface SlackOptionGroup {
  label: SlackPlainTextObject;
  options: SlackOptionObject[];
}

export interface SlackOverflowElement {
  type: 'overflow';
  action_id: string;
  options: SlackOptionObject[];
}

export interface SlackStaticSelectElement {
  type: 'static_select';
  action_id: string;
  placeholder?: SlackPlainTextObject;
  options?: SlackOptionObject[];
  option_groups?: SlackOptionGroup[];
  initial_option?: SlackOptionObject;
}

export interface SlackMultiStaticSelectElement {
  type: 'multi_static_select';
  action_id: string;
  placeholder?: SlackPlainTextObject;
  options?: SlackOptionObject[];
  option_groups?: SlackOptionGroup[];
  initial_options?: SlackOptionObject[];
  max_selected_items?: number;
}

export interface SlackRadioButtonsElement {
  type: 'radio_buttons';
  action_id: string;
  options: SlackOptionObject[];
  initial_option?: SlackOptionObject;
}

export interface SlackCheckboxesElement {
  type: 'checkboxes';
  action_id: string;
  options: SlackOptionObject[];
  initial_options?: SlackOptionObject[];
}

/** Elements Slack permits inside an `actions` block. */
export type SlackActionElement =
  | SlackButtonElement
  | SlackOverflowElement
  | SlackStaticSelectElement
  | SlackMultiStaticSelectElement
  | SlackRadioButtonsElement
  | SlackCheckboxesElement;

/** Elements Slack permits as a `section.accessory`. */
export type SlackSectionAccessory =
  | SlackButtonElement
  | SlackImageElement
  | SlackOverflowElement
  | SlackStaticSelectElement
  | SlackMultiStaticSelectElement
  | SlackRadioButtonsElement
  | SlackCheckboxesElement;

export interface SlackActionsBlock {
  type: 'actions';
  block_id?: string;
  elements: SlackActionElement[];
}

/** A plain table cell. Strings and numbers use this; see {@link SlackTableCell}. */
export interface SlackRawTextElement {
  type: 'raw_text';
  text: string;
}

/**
 * One table cell. Badge and toned values need the `rich_text` form so a `tag`
 * or bold run can sit inside the grid.
 */
export type SlackTableCell = SlackRawTextElement | SlackRichTextBlock;

/**
 * Per-column behavior, positional: entry N configures column N.
 *
 * Trailing columns without an entry keep Slack's defaults (left-aligned, no
 * wrapping), and a `null` entry skips a column.
 */
export interface SlackTableColumnSetting {
  align?: 'left' | 'center' | 'right';
  is_wrapped?: boolean;
}

/**
 * Native `table` block, whose first row renders as the header.
 *
 * Cells, rows, and columns are capped by Slack; see `SLACK_LIMITS`.
 * https://docs.slack.dev/reference/block-kit/blocks/table-block
 */
export interface SlackTableBlock {
  type: 'table';
  block_id?: string;
  rows: SlackTableCell[][];
  column_settings?: Array<SlackTableColumnSetting | null>;
}

/** One labelled value of a {@link SlackDataVisualizationBlock}: a pie segment, or a series' point at a category. */
export interface SlackDataVisualizationDatum {
  label: string;
  value: number;
}

/** One series of a bar, area or line chart: one point per category. */
export interface SlackDataVisualizationSeries {
  /** Unique in the chart. */
  name: string;
  data: SlackDataVisualizationDatum[];
}

/** What a {@link SlackDataVisualizationBlock} draws. */
export type SlackDataVisualizationChart =
  | {
      type: 'pie';
      /** Each `value` greater than 0. */
      segments: SlackDataVisualizationDatum[];
    }
  | {
      type: 'bar' | 'area' | 'line';
      series: SlackDataVisualizationSeries[];
      axis_config: {
        /** Every point's `label`, in drawing order. */
        categories: string[];
        x_label?: string;
        y_label?: string;
      };
    };

/**
 * Native chart Slack draws itself. Slack rejects one inside a `container`, and more than `SLACK_LIMITS.dataVisualizationsPerMessage` in a message.
 *
 * https://docs.slack.dev/reference/block-kit/blocks/data-visualization-block
 */
export interface SlackDataVisualizationBlock {
  type: 'data_visualization';
  block_id?: string;
  title: string;
  chart: SlackDataVisualizationChart;
}

/** A number cell of a {@link SlackDataTableBlock}. Slack sorts a column numerically only when every cell in it is one. */
export interface SlackRawNumberElement {
  type: 'raw_number';
  value: number;
  text?: string;
}

/** One {@link SlackDataTableBlock} cell. A header cell cannot be `rich_text`. */
export type SlackDataTableCell =
  SlackRawTextElement | SlackRawNumberElement | SlackRichTextBlock;

/**
 * Native `data_table` block, which Slack pages and sorts. Its first row is the header, and every row has the same length.
 *
 * Messages and Home tabs only, never inside a `container`; see `SLACK_LIMITS`.
 * https://docs.slack.dev/reference/block-kit/blocks/data-table-block/
 */
export interface SlackDataTableBlock {
  type: 'data_table';
  block_id?: string;
  caption: string;
  rows: SlackDataTableCell[][];
  page_size?: number;
  /** The column that names each row for screen readers. Defaults to 0. */
  row_header_column_index?: number;
}

/** Blocks a {@link SlackContainerBlock} holds. Slack also accepts `file` and `input`, which this subset does not model. */
export type SlackContainerChildBlock =
  | SlackHeaderBlock
  | SlackSectionBlock
  | SlackDividerBlock
  | SlackImageBlock
  | SlackVideoBlock
  | SlackContextBlock
  | SlackActionsBlock
  | SlackRichTextBlock
  | SlackTableBlock
  | SlackLayoutBlock;

/** Blocks Slack accepts in a {@link SlackLayoutBlock}'s `fallback`, the stable blocks every client draws. */
export type SlackLayoutFallbackBlock =
  | SlackContextBlock
  | SlackDividerBlock
  | SlackHeaderBlock
  | SlackImageBlock
  | SlackRichTextBlock
  | SlackSectionBlock
  | SlackTableBlock
  | SlackVideoBlock;

/** Blocks a {@link SlackLayoutItem} holds: any but another layout. Slack also accepts `alert`, `card`, `carousel`, `file` and `input`, which this subset does not model. */
export type SlackLayoutChildBlock = Exclude<SlackBlock, SlackLayoutBlock>;

/** One cell of a {@link SlackLayoutRow}. */
export interface SlackLayoutItem {
  block: SlackLayoutChildBlock;
  /** A weight within the row, 1, 2 and 3; defaults to `standard`. */
  width?: 'narrow' | 'standard' | 'wide';
  /** Omit to fill the cell. */
  horizontal_alignment?: 'start' | 'center' | 'end';
}

/** Items side by side; between 1 and `SLACK_LIMITS.layoutRowItems`. */
export interface SlackLayoutRow {
  items: SlackLayoutItem[];
}

/**
 * Blocks in rows of items side by side, stacked on mobile. Slack rejects more than two levels of `layout` and `container` nested in each other, a `carousel`, `data_table` or `data_visualization` sharing a row with another of them, and a `data_visualization` given half its row or less.
 *
 * https://docs.slack.dev/reference/block-kit/blocks/layout-block
 */
export interface SlackLayoutBlock {
  type: 'layout';
  block_id?: string;
  /** Shown, in bold, only when `is_label_visible`; not an accessible name. */
  label: string;
  /** Between 1 and `SLACK_LIMITS.layoutRows`. */
  rows: SlackLayoutRow[];
  is_label_visible?: boolean;
  grid_lines?: 'none' | 'rows' | 'outer';
  /** What a client that cannot draw a layout shows in its place. Slack shows nothing when it is empty or absent. */
  fallback?: SlackLayoutFallbackBlock[];
}

interface SlackContainerFields {
  type: 'container';
  block_id?: string;
  subtitle?: SlackTextObject;
  icon?: SlackImageElement;
  /** Between 1 and `SLACK_LIMITS.containerChildBlocks`; Slack rejects a nested `container`. */
  child_blocks: SlackContainerChildBlock[];
  width?: 'narrow' | 'standard' | 'wide' | 'full';
  is_collapsible?: boolean;
  /** Only honored when `is_collapsible` is set. */
  default_collapsed?: boolean;
  /** Only honored when the container is not collapsible. */
  has_header_divider?: boolean;
}

/**
 * Titled group of child blocks, optionally collapsible. Slack shows
 * `rich_text_title` over `title` when both are set.
 *
 * https://docs.slack.dev/reference/block-kit/blocks/container-block
 */
export type SlackContainerBlock = SlackContainerFields &
  (
    | { title: SlackPlainTextObject; rich_text_title?: SlackRichTextBlock }
    | { title?: SlackPlainTextObject; rich_text_title: SlackRichTextBlock }
  );

/** Every block this renderer emits, and what a `slack` renderer returns. */
export type SlackBlock =
  | SlackContainerChildBlock
  | SlackContainerBlock
  | SlackDataVisualizationBlock
  | SlackDataTableBlock;
