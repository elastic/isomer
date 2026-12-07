/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLACK_LIMITS,
  type SlackDataVisualizationBlock,
  type SlackDataVisualizationDatum,
} from './blocks';
import {
  fieldLimitProblems,
  fitFields,
  overCharLimit,
  overCount,
  SLACK_FIELD_LIMITS,
} from './field_limits';
import { clampSlackText } from './format';

const overLabel = (where: string, label: string): string[] =>
  overCharLimit(where, label, SLACK_LIMITS.dataVisualizationLabelChars);

const empty = (where: string, count: number): string[] =>
  count === 0 ? [`${where} is empty; Slack requires at least 1.`] : [];

const datumProblems = (
  where: string,
  data: readonly SlackDataVisualizationDatum[]
): string[] =>
  data.flatMap(({ label, value }, index) => [
    ...overLabel(`${where}[${index}] label`, label),
    ...(Number.isFinite(value)
      ? []
      : [
          `${where}[${index}] value is ${value}; Slack requires a finite number.`,
        ]),
  ]);

/** Where `block` breaks a `data_visualization` rule, one message per problem. */
export const dataVisualizationProblems = (
  where: string,
  block: SlackDataVisualizationBlock
): string[] => {
  const { chart } = block;
  const own = fieldLimitProblems(
    where,
    block,
    SLACK_FIELD_LIMITS.dataVisualization
  );
  if (chart.type === 'pie') {
    const { segments } = chart;
    return [
      ...own,
      ...empty(`${where} segments`, segments.length),
      ...overCount(
        `${where} segments`,
        segments.length,
        SLACK_LIMITS.dataVisualizationSeries
      ),
      ...datumProblems(`${where} segments`, segments),
      ...segments.flatMap(({ value }, index) =>
        !Number.isFinite(value) || value > 0
          ? []
          : [
              `${where} segments[${index}] value is ${value}; Slack requires more than 0.`,
            ]
      ),
    ];
  }
  const {
    series,
    axis_config: { categories, x_label, y_label },
  } = chart;
  const names = series.map(({ name }) => name);
  return [
    ...own,
    ...empty(`${where} series`, series.length),
    ...overCount(
      `${where} series`,
      series.length,
      SLACK_LIMITS.dataVisualizationSeries
    ),
    ...empty(`${where} categories`, categories.length),
    ...overCount(
      `${where} categories`,
      categories.length,
      SLACK_LIMITS.dataVisualizationPoints
    ),
    ...categories.flatMap((category, index) =>
      overLabel(`${where} categories[${index}]`, category)
    ),
    ...(new Set(categories).size < categories.length
      ? [
          `${where} categories repeat a label; Slack requires each to be unique.`,
        ]
      : []),
    ...overCharLimit(
      `${where} x_label`,
      x_label,
      SLACK_LIMITS.dataVisualizationAxisLabelChars
    ),
    ...overCharLimit(
      `${where} y_label`,
      y_label,
      SLACK_LIMITS.dataVisualizationAxisLabelChars
    ),
    ...(new Set(names).size < names.length
      ? [`${where} series repeat a name; Slack requires each to be unique.`]
      : []),
    ...series.flatMap(({ name, data }, index) => {
      const at = `${where} series[${index}]`;
      const labels = data.map(({ label }) => label);
      return [
        ...overLabel(`${at} name`, name),
        ...datumProblems(`${at} data`, data),
        ...(labels.length === categories.length &&
        labels.every((label) => categories.includes(label)) &&
        new Set(labels).size === labels.length
          ? []
          : [
              `${at} data does not have one point per category; Slack requires it.`,
            ]),
      ];
    }),
  ];
};

const clampAxisLabel = (label: string): string =>
  clampSlackText(label, SLACK_LIMITS.dataVisualizationAxisLabelChars);

/** `block` with its title and axis labels cut to Slack's limits. Labels are matched across the chart, so they are never cut. */
export const fitDataVisualization = (
  block: SlackDataVisualizationBlock
): SlackDataVisualizationBlock => {
  const { chart } = block;
  const fitted = fitFields(
    chart.type === 'pie'
      ? block
      : {
          ...block,
          chart: {
            ...chart,
            axis_config: {
              ...chart.axis_config,
              ...(chart.axis_config.x_label !== undefined && {
                x_label: clampAxisLabel(chart.axis_config.x_label),
              }),
              ...(chart.axis_config.y_label !== undefined && {
                y_label: clampAxisLabel(chart.axis_config.y_label),
              }),
            },
          },
        },
    SLACK_FIELD_LIMITS.dataVisualization
  );
  return fitted;
};
