/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type PrimitiveNodeOf,
  primitiveNodeSchema,
  z,
} from '@elastic/isomer-sdk/schema';

import { MAX_EPOCH } from '../../coordinates';
import { isoDateTimeEpoch } from '../../iso_date_time';
import {
  brushingInteractionsSchemaFor,
  chartCoreShape,
  colorValueSchema,
  COLUMN_REF_RULE,
  columnRefSchema,
  crossSuperRefine,
  glyphSchema,
  interactionsCoreShape,
  KEY_PART_RULE,
  portableFormatSchema,
} from '../../schema';

import { checkXyChart, XY_RULES } from './checks';

export { XY_RULES } from './checks';

const XY_LEGEND_STATISTICS = [
  'min',
  'max',
  'avg',
  'median',
  'range',
  'last_value',
  'last_non_null_value',
  'first_value',
  'first_non_null_value',
  'difference',
  'difference_percentage',
  'count',
  'total',
  'standard_deviation',
  'variance',
  'distinct_count',
  'current_and_last_value',
] as const;

const XY_SERIES_KEY_RULE = `A series key, for \`colors.byKey\` and \`interactions.initial.hiddenSeries\`, is the y column id without \`splitBy\`; with \`splitBy\` it is the split cell, which for a \`date\` column is the first row's cell among those showing one instant, prefixed by the y column id and ":" when the layer has more than one y column or more than one data layer has \`splitBy\`. Series that share a key, such as two layers plotting one y column, share its \`colors.byKey\` entry and hidden state. The y column id and the split cell are each a key part. ${KEY_PART_RULE}`;

const dateOrNumberSchema = z
  .union([
    z.number().min(-MAX_EPOCH).max(MAX_EPOCH),
    z.string().check(
      crossSuperRefine<string>(
        (value, context) => {
          if (
            typeof value === 'string' &&
            isoDateTimeEpoch(value) === undefined
          ) {
            context.addIssue({ code: 'custom', message: XY_RULES.time });
          }
        },
        [XY_RULES.time]
      )
    ),
  ])
  .describe(
    `Epoch milliseconds within the \`Date\` range, ±8.64e15, or an ISO 8601 date-time. ${XY_RULES.time}`
  );

/** The least and greatest `size.height`, in pixels. */
export const XY_HEIGHT_RANGE = { min: 120, max: 1200 } as const;
/** The least and greatest `size.aspectRatio`, width over height. */
export const XY_ASPECT_RATIO_RANGE = { min: 0.5, max: 8 } as const;

/** What a valid `size` is, which a rejected one reports. */
export const XY_SIZE_RULE = `A \`size\` is \`{ height }\`, a whole number of pixels from ${XY_HEIGHT_RANGE.min} to ${XY_HEIGHT_RANGE.max}, or \`{ aspectRatio }\`, width over height from ${XY_ASPECT_RATIO_RANGE.min} to ${XY_ASPECT_RATIO_RANGE.max}, never both.`;

const xySizeSchema = z
  .union(
    [
      z.strictObject({
        height: z
          .number()
          .int()
          .min(XY_HEIGHT_RANGE.min)
          .max(XY_HEIGHT_RANGE.max)
          .describe(
            `The chart's height in pixels, at any width, from ${XY_HEIGHT_RANGE.min} to ${XY_HEIGHT_RANGE.max}.`
          ),
      }),
      z.strictObject({
        aspectRatio: z
          .number()
          .min(XY_ASPECT_RATIO_RANGE.min)
          .max(XY_ASPECT_RATIO_RANGE.max)
          .describe(
            `The chart's width over its height, from ${XY_ASPECT_RATIO_RANGE.min} to ${XY_ASPECT_RATIO_RANGE.max}, so \`2\` is twice as wide as tall.`
          ),
      }),
    ],
    { error: () => XY_SIZE_RULE }
  )
  .describe(
    `The box a drawn chart (React, HTML, image) takes. ${XY_SIZE_RULE} An \`aspectRatio\` applies to the width the page lays out. Absent means 16:9, at least 300 px tall over time. A \`grid\` panel's size or a host's still wins, and text, Markdown and Slack ignore it, so a chart at the top level stays a native Slack chart. A way to make a chart shorter without a \`grid\`.`
  );

const strokeDashSchema = z.enum(['solid', 'dashed', 'dotted']);

const dataLayerSchema = z
  .strictObject({
    kind: z.literal('data'),
    mark: z
      .enum(['line', 'area', 'bar'])
      .describe('How every series in the layer draws.'),
    stack: z
      .enum(['stacked', 'percentage'])
      .optional()
      .describe(`Absent means unstacked. ${XY_RULES.stack}`),
    x: columnRefSchema
      .optional()
      .describe(
        `The x column. Layers from different source tables share it: each table's x field maps to this one column. ${XY_RULES.sharedX} ${COLUMN_REF_RULE}`
      ),
    y: z
      .array(
        z.strictObject({
          column: columnRefSchema,
          axis: z
            .enum(['y', 'y2'])
            .optional()
            .describe('`y2` is the opposite side. Absent means `y`.'),
          color: colorValueSchema
            .optional()
            .describe('The series color when the layer has no `splitBy`.'),
        })
      )
      .min(1)
      .describe(`${XY_RULES.yType} ${XY_RULES.uniqueY}`),
    splitBy: columnRefSchema
      .optional()
      .describe('One series per distinct value in this column.'),
    rows: z
      .tuple([z.int().min(0), z.int().min(0)])
      .optional()
      .describe(
        `The rows this layer reads, when layers come from different source tables appended in layer order. Absent means every row. ${XY_RULES.rows}`
      ),
  })
  .describe('Series drawn from columns of `data`.');

const referenceLineSchema = z.strictObject({
  value: z.number().describe('Where the line sits, in the axis domain.'),
  axis: z
    .enum(['x', 'y', 'y2'])
    .optional()
    .describe(
      'Absent means `y`. On a time x axis the value is epoch milliseconds.'
    ),
  label: z
    .string()
    .optional()
    .describe(
      'Text drawn beside the line, which names it in the chart’s text. Absent means none, or the formatted `value` when `showText` is true.'
    ),
  format: portableFormatSchema
    .optional()
    .describe(
      'How `value` prints beside the line when `showText` is true, and in the chart’s text. Absent means the format of the line’s axis.'
    ),
  showText: z
    .boolean()
    .optional()
    .describe(
      'Prints the formatted `value` beside the line when there is no `label`. Absent means false.'
    ),
  color: colorValueSchema
    .optional()
    .describe('Absent means the chart’s text color.'),
  fill: z
    .enum(['above', 'below'])
    .optional()
    .describe(
      'Shades the plot from the line to the end of its axis: `above` toward larger values, `below` toward smaller. Absent means no shading.'
    ),
  icon: glyphSchema
    .optional()
    .describe('A glyph drawn with the line. Absent means none.'),
  strokeWidth: z
    .number()
    .min(1)
    .max(10)
    .optional()
    .describe('In pixels. Absent means 1.'),
  strokeDash: strokeDashSchema.optional().describe('Absent means `solid`.'),
  textPosition: z
    .enum(['auto', 'left', 'right'])
    .optional()
    .describe(
      'Which end of a `y` or `y2` line its text and icon sit at, as a vertical chart draws it: `left` at the plot’s left edge, `right` at its right. Absent means `auto`: away from the line’s axis when the chart draws one y axis, beside it when it draws both. An `x` line’s text sits at its top end. A `horizontal` chart turns each placement with its axes.'
    ),
});

const referenceLinesLayerSchema = z
  .strictObject({
    kind: z.literal('referenceLines'),
    lines: z.array(referenceLineSchema).min(1).describe('One line each.'),
  })
  .describe(
    'Lines at fixed values. They carry no rows and are never selected.'
  );

const annotationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('point'),
    at: dateOrNumberSchema,
    label: z
      .string()
      .optional()
      .describe(
        'Names the event in its tooltip, the legend and the chart’s text. Absent means the tooltip shows the time alone, the legend leaves the event out, and the text names the event by `text`.'
      ),
    text: z
      .string()
      .optional()
      .describe(
        'Text drawn beside the marker, never in the tooltip. Absent means none.'
      ),
    color: colorValueSchema
      .optional()
      .describe('Absent means the chart’s subdued text color.'),
    icon: glyphSchema
      .optional()
      .describe(
        'The glyph its marker draws at the top of the plot. Absent means Kibana’s default marker, an outlined triangle pointing at the plot.'
      ),
    line: z
      .strictObject({
        width: z.number().min(1).max(10),
        dash: strokeDashSchema,
      })
      .optional()
      .describe(
        'The line drawn at the event: `width` in pixels and its `dash`. Absent means 1 pixel, `solid`.'
      ),
    hidden: z
      .boolean()
      .optional()
      .describe(
        'Host state, not drawing: true leaves the event out of the chart, so no renderer draws, lists or describes it. Absent means false.'
      ),
  }),
  z.strictObject({
    kind: z.literal('range'),
    from: dateOrNumberSchema,
    to: dateOrNumberSchema,
    label: z
      .string()
      .optional()
      .describe(
        'Names the range in its tooltip, the legend and the chart’s text. Absent means the tooltip and text show the times alone, and the legend leaves the range out.'
      ),
    color: colorValueSchema
      .optional()
      .describe(
        'Drawn as given, alpha included. Absent means the chart’s subdued text color at 10% opacity.'
      ),
    fill: z
      .enum(['inside', 'outside'])
      .optional()
      .describe(
        '`inside` shades the plot between `from` and `to`; `outside` leaves the plot clear and draws the range as a strip beside the x axis, outside the plot, at least 8 pixels deep. Absent means `inside`.'
      ),
    hidden: z
      .boolean()
      .optional()
      .describe(
        'Host state, not drawing: true leaves the range out of the chart, so no renderer draws, lists or describes it. Absent means false.'
      ),
  }),
]);

const annotationsLayerSchema = z
  .strictObject({
    kind: z.literal('annotations'),
    events: z
      .array(annotationSchema)
      .min(1)
      .describe('A `point` at one time or a `range` between two.'),
  })
  .describe(
    `Events on the x axis, resolved to fixed times. They carry no rows and are never selected. ${XY_RULES.rangeOrder}`
  );

const axisShape = {
  title: z.string().optional().describe('Absent means no title.'),
  ticks: z
    .boolean()
    .optional()
    .describe(
      'Shows the axis’s tick marks and tick labels. Absent means true.'
    ),
  grid: z
    .boolean()
    .optional()
    .describe('Shows a grid line at each tick. Absent means true.'),
  labelOrientation: z
    .enum(['horizontal', 'vertical', 'angled'])
    .optional()
    .describe(
      'How tick labels turn, counterclockwise from level so they read upward: `angled` is 45 degrees and `vertical` 90. Absent means `horizontal`. A time x axis on a vertical chart is always `horizontal`.'
    ),
};

const yAxisSchema = z.strictObject({
  ...axisShape,
  tickFormat: portableFormatSchema
    .optional()
    .describe(
      'How tick labels print, such as compact notation for `4K`. It changes no cell, tooltip, legend statistic, value label or text. Absent means the format of the column the axis shows.'
    ),
  scale: z
    .enum(['linear', 'log', 'sqrt'])
    .optional()
    .describe('Absent means `linear`.'),
  domain: z
    .discriminatedUnion('kind', [
      z
        .strictObject({ kind: z.literal('full') })
        .describe(
          'From the data, extended to include zero for bars and areas.'
        ),
      z
        .strictObject({ kind: z.literal('fit') })
        .describe('From the data alone.'),
      z
        .strictObject({
          kind: z.literal('custom'),
          min: z.number().optional(),
          max: z.number().optional(),
        })
        .describe(
          `From \`min\` to \`max\`, exactly, with no rounding at either end. An absent bound comes from the data, extended to include zero except on a \`log\` axis. ${XY_RULES.customDomain}`
        ),
    ])
    .optional()
    .describe('The values the axis spans. Absent means `full`.'),
  rounding: z
    .boolean()
    .optional()
    .describe(
      'Round a domain from the data out to readable values. Ignored on a `custom` domain, including the end it leaves to the data. Absent means true.'
    ),
});

const xAxisSchema = z.strictObject({
  ...axisShape,
  scale: z
    .enum(['ordinal', 'temporal', 'linear'])
    .optional()
    .describe(
      'Absent means the x column’s type decides: `temporal` for `date`, `linear` for `number`, else `ordinal`, one position per distinct value.'
    ),
  domain: z
    .discriminatedUnion('kind', [
      z
        .strictObject({ kind: z.literal('fit') })
        .describe('From the data alone.'),
      z
        .strictObject({
          kind: z.literal('custom'),
          min: z.number(),
          max: z.number(),
        })
        .describe(`From \`min\` to \`max\`. ${XY_RULES.customDomain}`),
    ])
    .optional()
    .describe(
      'The values a continuous axis spans. Absent means `fit`. Ignored on an `ordinal` axis.'
    ),
  rounding: yAxisSchema.shape.rounding,
  interval: z
    .number()
    .positive()
    .optional()
    .describe(
      'The bucket width in x units, such as milliseconds on a `temporal` axis, from the aggregation that built the x column. It decides which buckets cross `style.partialBuckets` and how wide an engine draws bars. A value wider than the smallest spacing between x values yields to that spacing, which absent also means. Ignored on an `ordinal` axis.'
    ),
});

const XY_DESCRIPTION = [
  'Lines, areas and bars over a shared x axis, with reference lines and annotations.',
  XY_SERIES_KEY_RULE,
  ...Object.values(XY_RULES),
].join(' ');

const xyChartObjectSchema = z.object({
  ...chartCoreShape,
  ...interactionsCoreShape,
  interactions: brushingInteractionsSchemaFor(
    ['datum', 'series', 'category', 'legend'],
    {
      hiddenSeries: z
        .array(z.string())
        .optional()
        .describe('Series keys hidden until the reader shows them.'),
    }
  ).optional(),
  size: xySizeSchema.optional(),
  orientation: z
    .enum(['vertical', 'horizontal'])
    .optional()
    .describe(
      '`horizontal` puts x on the vertical axis. Absent means `vertical`.'
    ),
  layers: z
    .array(
      z.discriminatedUnion('kind', [
        dataLayerSchema,
        referenceLinesLayerSchema,
        annotationsLayerSchema,
      ])
    )
    .min(1)
    .max(100)
    .describe(
      'Drawn in order, so later layers are on top. At most 100, as Kibana allows.'
    ),
  axes: z
    .strictObject({
      x: xAxisSchema.optional(),
      y: yAxisSchema.optional(),
      y2: yAxisSchema.optional(),
    })
    .optional()
    .describe(
      'Options for each axis. `y2` is the axis on the opposite side from `y`, drawn when a series or reference line uses it.'
    ),
  legend: z
    .strictObject({
      visibility: z
        .enum(['auto', 'visible', 'hidden'])
        .optional()
        .describe(
          '`auto` shows the legend when the chart has more than one series or lists an annotation. Absent means `auto`.'
        ),
      position: z
        .enum(['top', 'bottom', 'left', 'right'])
        .optional()
        .describe(
          'The side of the chart the legend sits on. Absent means `right`.'
        ),
      inside: z
        .enum(['top_left', 'top_right', 'bottom_left', 'bottom_right'])
        .optional()
        .describe(
          'Draws the legend inside the plot at this corner, instead of at `position`. Absent means outside the plot.'
        ),
      layout: z
        .enum(['grid', 'list'])
        .optional()
        .describe(
          'How a legend at the `top` or `bottom` flows: `list` runs items along a line, `grid` sets them in columns. Absent means `list`.'
        ),
      columns: z
        .int()
        .min(1)
        .max(5)
        .optional()
        .describe(
          'Columns of items in a legend drawn `inside` the plot. Absent means 1.'
        ),
      maxLines: z
        .int()
        .min(1)
        .optional()
        .describe('Lines before a legend item truncates. Absent means 1.'),
      size: z
        .enum(['auto', 's', 'm', 'l', 'xl'])
        .optional()
        .describe(
          'The legend’s width at the `left` or `right`, or its height at the `top` or `bottom`: `s` 80, `m` 130, `l` 180 and `xl` 230 pixels, at most 70% of the chart’s; `auto` fits its items. Absent means `auto`.'
        ),
      statistics: z
        .array(z.enum(XY_LEGEND_STATISTICS))
        .max(XY_LEGEND_STATISTICS.length)
        .optional()
        .describe(
          [
            'Values computed for each series and shown beside it, in this order, on a `temporal` or `linear` x axis; an `ordinal` one shows none. `first_value` and `last_value` are the series’ values at the chart’s first and last x position, missing where it has none there; `current_and_last_value` is `last_value`, or the value at the cursor while a reader hovers. `first_non_null_value` and `last_non_null_value` are its first and last values that are neither missing nor 0; `difference` is the last of those minus the first, and `difference_percentage` that difference over the last, printed as a percentage with one fraction digit. `min`, `max`, `avg`, `median`, `range` (max minus min), `total`, `count`, `distinct_count`, and `variance` and `standard_deviation` (with n − 1 degrees of freedom) skip missing values; `total` of none is 0. All but `difference_percentage` print in the y column’s format. Absent means none.',
            XY_RULES.uniqueStatistics,
          ].join(' ')
        ),
      seriesHeader: z
        .string()
        .optional()
        .describe('A heading above the series names. Absent means none.'),
      annotations: z
        .enum(['show', 'hide'])
        .optional()
        .describe(
          '`show` lists each shown annotation with a `label` after the series, in layer order, a point with its marker and a range with its fill as the swatch; an entry whose kind, label, color and glyph match an earlier one is listed once. `hide` lists series alone. Absent means `show`.'
        ),
    })
    .optional()
    .describe('Where the legend sits and what it lists.'),
  style: z
    .strictObject({
      interpolation: z
        .enum(['linear', 'smooth', 'stepped'])
        .optional()
        .describe(
          'How lines and areas join their points: `linear` with straight lines; `smooth` with a monotone cubic curve along x, which passes through every point and never overshoots one; `stepped` with steps that hold each value until the next point. Absent means `linear`.'
        ),
      fitting: z
        .strictObject({
          kind: z
            .enum([
              'none',
              'zero',
              'linear',
              'carry',
              'lookahead',
              'average',
              'nearest',
            ])
            .describe(
              'What stands in for a missing value: `none` leaves a gap, `zero` is 0, `linear` a straight line between its neighbors, `carry` the value before it, `lookahead` the value after it, `average` its neighbors’ mean, and `nearest` the closer neighbor’s value.'
            ),
          emphasize: z
            .boolean()
            .optional()
            .describe(
              'Draws fitted stretches as measured ones draw: a solid line, and an area filled at `areaOpacity`, or 0.5 when that is 0. Absent means false: a fitted stretch draws its line dashed, 5 pixels on and 5 off, and its area at 0.15 opacity.'
            ),
          extend: z
            .enum(['none', 'zero', 'nearest'])
            .optional()
            .describe(
              'What a series draws before its first value and after its last: nothing, 0, or the nearest value. Absent means `none`.'
            ),
        })
        .optional()
        .describe(
          'How lines and areas cross missing values. Absent means gaps stay gaps.'
        ),
      points: z
        .enum(['auto', 'visible', 'hidden'])
        .optional()
        .describe(
          'Whether lines and areas mark each value with a point. `auto` shows points where they have room. Absent means `auto`.'
        ),
      areaOpacity: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe(
          'The opacity of area fills, from 0 (transparent) to 1 (opaque). Absent means 0.3.'
        ),
      areaFill: z
        .enum(['solid', 'gradient'])
        .optional()
        .describe(
          '`solid` fills an area at `areaOpacity`. `gradient` fades it along an in-out sine from `areaOpacity` × 4⁄3 at the top of the area to `areaOpacity` ÷ 6 at its bottom, or ÷ 3 in a stacked layer with `splitBy`, never past opaque. Absent means `gradient`.'
        ),
      barMinimumHeight: z
        .number()
        .min(0)
        .optional()
        .describe(
          'The least length a bar with a value draws at, in pixels. Absent means 1.'
        ),
      barValueLabels: z
        .boolean()
        .optional()
        .describe('Prints each bar’s value on it. Absent means false.'),
      partialBuckets: z
        .strictObject({ from: dateOrNumberSchema, to: dateOrNumberSchema })
        .optional()
        .describe(
          'The queried time range. The plot beyond each edge is shaded in EUI’s `darkShade` at 20% opacity in the light scheme, or `lightShade` at 60% in the dark, and a bucket that crosses either edge is partial: its tooltip notes the bucket may hold partial data.'
        ),
      currentTime: dateOrNumberSchema
        .optional()
        .describe(
          'Where to draw the current time marker: a 2-pixel line across the plot at this time, in EUI’s `danger` color at 70% opacity, with no tooltip. Absent means no marker.'
        ),
    })
    .optional()
    .describe('Options every series shares.'),
  slack: z
    .strictObject({
      thin: z
        .boolean()
        .optional()
        .describe(
          'On a `temporal` or `linear` x axis with more categories than Slack draws, drop categories evenly, keeping every shown series’ highest and lowest value, so Slack draws the chart. Absent means false: Slack shows its fallback, the table or the picture.'
        ),
      annotations: z
        .enum(['above', 'below'])
        .optional()
        .describe(
          'Where the annotations and reference lines go, as a bulleted item per annotation name and then the reference-line sentence: `above` the chart with its other sentences, or `below` it. Absent means `below`.'
        ),
      summary: z
        .enum(['above', 'below', 'none'])
        .optional()
        .describe(
          'Where the generated summary goes: `above` the chart with its other sentences, `below` it as a caption, or `none`, left out beside the chart, which already shows its title, series and values, and kept with its fallback. The `description` and notes stay above. Absent means `above`.'
        ),
    })
    .optional()
    .describe(
      'How Slack draws the chart where it draws it natively, as a `data_visualization` block.'
    ),
});

export type XyChartInput = z.infer<typeof xyChartObjectSchema>;

/** An x/y chart: line, area and bar layers over typed data, with reference lines and annotations. */
export const schema = xyChartObjectSchema
  .describe(XY_DESCRIPTION)
  .check(checkXyChart);

/**
 * The `xyChart` node schema as a composition validates it: `type` first, `id`
 * and `surfaces`, and closed to unknown keys.
 */
export const nodeSchema = primitiveNodeSchema('xyChart', schema);

/** A validated `xyChart` node. */
export type XyChartNode = PrimitiveNodeOf<'xyChart', typeof schema>;
