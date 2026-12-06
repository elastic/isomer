/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveExample } from '@elastic/isomer-sdk/schema';

import type { ChartColumn } from '../../schema';
import { NUMBER, PERCENT } from '../../schema';

import type { TableNode } from './schema';

const service: ChartColumn = {
  id: 'service',
  label: 'service.name',
  type: 'string',
  role: 'dimension',
};

/** A `table` of a few services. The catalog's example. */
export const tableServiceOwners: TableNode = {
  type: 'table',
  title: 'Service owners',
  data: {
    columns: [
      service,
      { id: 'team', label: 'Team', type: 'string', role: 'dimension' },
      {
        id: 'incidents',
        label: 'Open incidents',
        type: 'number',
        role: 'metric',
        format: NUMBER,
      },
      {
        id: 'uptime',
        label: 'Uptime',
        type: 'number',
        role: 'metric',
        format: PERCENT,
      },
    ],
    rows: [
      ['checkout', 'Payments', 2, 0.9991],
      ['search', 'Discovery', 0, 0.9999],
      ['login', 'Identity', 1, 0.9978],
    ],
  },
};

/** Named `table` examples, each valid in a composition. */
export const examples: PrimitiveExample<TableNode>[] = [
  {
    name: 'Service owners',
    description:
      'A few rows shown as they are: two dimensions and two metrics, in `data` order.',
    node: tableServiceOwners,
  },
  {
    name: 'Missing, blank and multivalue cells',
    description:
      'A null cell, an empty string, a multivalue cell and a column with no values, which the Scene flags.',
    node: {
      type: 'table',
      title: 'Agents',
      data: {
        columns: [
          { ...service, id: 'agent', label: 'agent.name' },
          {
            id: 'tags',
            label: 'tags',
            type: 'string',
            role: 'dimension',
            multivalue: true,
          },
          {
            id: 'version',
            label: 'agent.version',
            type: 'string',
            role: 'dimension',
          },
          {
            id: 'unused',
            label: 'Average of cpu',
            type: 'number',
            role: 'metric',
            format: PERCENT,
          },
        ],
        rows: [
          ['filebeat', ['prod', 'eu'], '9.2.0', null],
          ['metricbeat', [], '', null],
          [null, null, '9.1.3', null],
        ],
      },
    },
  },
  {
    name: 'Chosen columns, widths, a link and emphasis',
    description:
      'Columns in an order of their own, one left out, a set width and alignment, compact rows, pre-rendered values, an emphasized row and a link.',
    node: {
      type: 'table',
      title: '[Logs] Top URLs',
      description: 'The most requested URLs in the last 24 hours.',
      data: {
        columns: [
          { id: 'url', label: 'url.full', type: 'string', role: 'dimension' },
          {
            id: 'count',
            label: 'Count of records',
            type: 'number',
            role: 'metric',
            format: NUMBER,
          },
          {
            id: 'agent',
            label: 'Top user agent',
            type: 'string',
            role: 'dimension',
          },
        ],
        rows: [
          [
            'https://www.elastic.co/downloads/beats/metricbeat',
            1_203,
            'Mozilla/5.0',
          ],
          ['https://www.elastic.co/guide/en/kibana', 970, 'curl/8.4.0'],
          ['https://www.elastic.co/', 312, 'Mozilla/5.0'],
        ],
        display: {
          url: ['/downloads/beats/metricbeat', '/guide/en/kibana', '/'],
        },
      },
      columns: [
        { column: 'count', alignment: 'center' },
        { column: 'url', width: 220 },
      ],
      density: 'compact',
      interactions: {
        link: {
          href: 'https://kibana.example.com/app/discover#/view/top-urls',
          label: 'Open in Discover',
        },
      },
      emphasis: [{ rows: [0], note: 'Most requested' }],
    },
  },
  {
    name: 'Wider than a Slack table',
    description:
      'One column per hour beside the region: more columns than a Slack `table` block holds, so Slack shows it as rich text.',
    node: {
      type: 'table',
      title: 'Requests per hour',
      data: {
        columns: [
          { ...service, id: 'region', label: 'cloud.region' },
          ...Array.from({ length: 24 }, (_, hour): ChartColumn => ({
            id: `h${hour}`,
            label: `${String(hour).padStart(2, '0')}:00`,
            type: 'number',
            role: 'metric',
            format: NUMBER,
          })),
        ],
        rows: ['us-east-1', 'eu-west-1'].map((region, index) => [
          region,
          ...Array.from(
            { length: 24 },
            (_, hour) => 400 + ((hour * 37 + index * 11) % 23) * 17
          ),
        ]),
      },
    },
  },
  {
    name: 'No rows',
    description: 'A query that matched nothing.',
    node: {
      type: 'table',
      title: 'Failed logins',
      data: {
        columns: [{ ...service, id: 'user', label: 'user.name' }],
        rows: [],
      },
    },
  },
];
