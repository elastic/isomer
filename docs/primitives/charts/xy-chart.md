---
navigation_title: xyChart
description: Lines, areas and bars over a shared x axis, with reference lines and annotations.
---

# `xyChart`

Lines, areas and bars over a shared x axis, on the [chart core](core.md).

| Field                      | What it is                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `size`                     | `{ height }` in pixels, 120 to 1200, or `{ aspectRatio }`, width over height, 0.5 to 8; never both. The box a drawn chart takes, so a composition can make a chart shorter without a `grid`. A host's or grid panel's `size` wins; text, Markdown and Slack ignore it, so a top-level chart stays native on Slack. Absent: the [size spec](rendering.md#chart-size) |
| `orientation`              | `vertical` (default) or `horizontal`, which puts x on the vertical axis                                                                                                                                                                                                                                                                                             |
| `layers`                   | Drawn in order. `data`, `referenceLines` and `annotations` layers                                                                                                                                                                                                                                                                                                   |
| `axes`                     | `x`, `y` and `y2`: `title?`, `ticks?`, `grid?`, `labelOrientation?`, `scale?`, `domain?`, `rounding?`; `y` and `y2` also `tickFormat?`; `x` also `interval?`, the bucket width                                                                                                                                                                                      |
| `legend`                   | `visibility`, `position`, `inside` (a corner), `layout`, `columns`, `maxLines`, `size`, `statistics`, `seriesHeader`, `annotations`                                                                                                                                                                                                                                 |
| `interactions`, `emphasis` | Selection, brushing, sync, a link, series hidden at first, and static highlights: [Interactions](interactions.md)                                                                                                                                                                                                                                                   |
| `style`                    | `interpolation`, `fitting`, `points`, `areaOpacity` (0 to 1, default 0.3), `areaFill`, `barMinimumHeight`, `barValueLabels`, `partialBuckets` (the queried range), `currentTime`                                                                                                                                                                                    |
| `slack`                    | `thin`, `annotations`, `summary`: how Slack draws the chart where it draws it natively ([Charts Slack draws](rendering.md#charts-slack-draws))                                                                                                                                                                                                                      |

Values and defaults, where a field is absent:

| Field                                      | Values                                                                                                                                                                                          | Absent means                                                                                                                                                                                                    |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layers[].stack`                           | `stacked`, `percentage`                                                                                                                                                                         | unstacked                                                                                                                                                                                                       |
| `layers[].y[].axis`                        | `y`, `y2`                                                                                                                                                                                       | `y`                                                                                                                                                                                                             |
| `axes.*.ticks`, `axes.*.grid`              | boolean                                                                                                                                                                                         | `true`                                                                                                                                                                                                          |
| `axes.*.labelOrientation`                  | `horizontal`, `angled` (45°), `vertical` (90°), turned counterclockwise                                                                                                                         | `horizontal`                                                                                                                                                                                                    |
| `axes.y.tickFormat`, `axes.y2.tickFormat`  | a portable format, such as `{ kind: 'number', notation: 'compact' }`                                                                                                                            | the format of the column the axis shows; changes tick labels only, never cells, tooltips, value labels, text or Slack                                                                                           |
| `axes.x.scale`                             | `ordinal`, `temporal`, `linear`                                                                                                                                                                 | by the x column's type: `temporal` for `date`, `linear` for `number`, else `ordinal`                                                                                                                            |
| `axes.x.domain`                            | `{ kind: 'fit' }`, `{ kind: 'custom', min, max }`                                                                                                                                               | `fit`                                                                                                                                                                                                           |
| `axes.y.scale`, `axes.y2.scale`            | `linear`, `log`, `sqrt`                                                                                                                                                                         | `linear`                                                                                                                                                                                                        |
| `axes.y.domain`, `axes.y2.domain`          | `{ kind: 'full' }`, `{ kind: 'fit' }`, `{ kind: 'custom', min?, max? }`                                                                                                                         | `full`: the data, extended to zero for bars and areas. A `custom` domain's bounds are exact; one left out comes from the data, extended to zero except on a `log` axis, and is not rounded                      |
| `axes.*.rounding`                          | boolean                                                                                                                                                                                         | `true`: a domain from the data rounds out to readable values. Ignored on a `custom` domain, including the end it leaves to the data                                                                             |
| `legend.visibility`                        | `auto`, `visible`, `hidden`                                                                                                                                                                     | `auto`: shown with more than one series, or with an annotation to list                                                                                                                                          |
| `legend.position`                          | `top`, `bottom`, `left`, `right`                                                                                                                                                                | `right`                                                                                                                                                                                                         |
| `legend.inside`                            | `top_left`, `top_right`, `bottom_left`, `bottom_right`                                                                                                                                          | outside the plot                                                                                                                                                                                                |
| `legend.layout`                            | `list`, `grid`                                                                                                                                                                                  | `list`                                                                                                                                                                                                          |
| `legend.columns`                           | 1 to 5, for a legend `inside` the plot                                                                                                                                                          | 1                                                                                                                                                                                                               |
| `legend.maxLines`                          | 1 or more                                                                                                                                                                                       | 1                                                                                                                                                                                                               |
| `legend.size`                              | `auto`, `s` (80 px), `m` (130), `l` (180), `xl` (230): the width at `left` or `right`, the height at `top` or `bottom`                                                                          | `auto`: fits its items                                                                                                                                                                                          |
| `legend.annotations`                       | `show`, `hide`                                                                                                                                                                                  | `show`: each shown annotation with a `label` follows the series ([Annotations in the legend](#annotations-in-the-legend))                                                                                       |
| `style.interpolation`                      | `linear`, `smooth` (monotone cubic in x), `stepped` (each value held until the next point)                                                                                                      | `linear`                                                                                                                                                                                                        |
| `style.fitting.kind`                       | `none`, `zero`, `linear`, `carry`, `lookahead`, `average`, `nearest`                                                                                                                            | `none`. A `percentage`-stacked area ignores `fitting` and draws a missing value as zero, as Lens draws it. Slack draws a line or area it fills natively ([Charts Slack draws](rendering.md#charts-slack-draws)) |
| `style.fitting.emphasize`                  | boolean                                                                                                                                                                                         | `false`: a fitted line dashes 5 px on, 5 px off, and a fitted area fills at 0.15 opacity                                                                                                                        |
| `style.fitting.extend`                     | `none`, `zero`, `nearest`                                                                                                                                                                       | `none`                                                                                                                                                                                                          |
| `style.points`                             | `auto`, `visible`, `hidden`                                                                                                                                                                     | `auto`                                                                                                                                                                                                          |
| `style.areaFill`                           | `solid`, `gradient`                                                                                                                                                                             | `gradient`: from `areaOpacity` × 4⁄3 at the top to `areaOpacity` ÷ 6 at the bottom, or ÷ 3 in a stacked layer with `splitBy`                                                                                    |
| `style.barMinimumHeight`                   | pixels                                                                                                                                                                                          | 1                                                                                                                                                                                                               |
| `style.barValueLabels`                     | boolean                                                                                                                                                                                         | `false`                                                                                                                                                                                                         |
| `slack.thin`                               | boolean: on a `temporal` or `linear` x axis past Slack's 20 categories, keep an evenly spaced subset holding each series' highest and lowest value ([Thinning](rendering.md#thinning))          | `false`: Slack shows its fallback, the table or the picture                                                                                                                                                     |
| `slack.annotations`                        | `above`, `below`: where Slack states the annotations and reference lines of a chart it draws: a bulleted item per annotation name then the reference-line sentence, under the chart or above it | `below`                                                                                                                                                                                                         |
| `slack.summary`                            | `above`, `below`, `none`: where Slack puts the summary of a chart it draws: above it, as a caption under it, or in its fallback only                                                            | `above`                                                                                                                                                                                                         |
| Reference line `axis`                      | `x`, `y`, `y2`                                                                                                                                                                                  | `y`                                                                                                                                                                                                             |
| Reference line `strokeWidth`, `strokeDash` | 1 to 10 px; `solid`, `dashed`, `dotted`                                                                                                                                                         | 1, `solid`                                                                                                                                                                                                      |
| Reference line `textPosition`              | `auto`, `left`, `right`                                                                                                                                                                         | `auto`: away from the line's axis with one y axis, beside it with two; an `x` line's text at its top                                                                                                            |
| Range annotation `color`                   | a [color](core.md#colorvalue), drawn as given, alpha included                                                                                                                                   | the chart's subdued text color at 10% opacity, as Lens fills a range                                                                                                                                            |
| Range annotation `fill`                    | `inside` (the plot between `from` and `to`), `outside` (a strip beside the x axis, outside the plot)                                                                                            | `inside`                                                                                                                                                                                                        |
| Point annotation `icon`, `line`            | a [glyph](core.md#glyphs); `{ width, dash }`                                                                                                                                                    | Kibana's default marker, an outlined triangle pointing at the plot; 1 px, `solid`                                                                                                                               |
| Annotation `hidden`                        | boolean                                                                                                                                                                                         | `false`                                                                                                                                                                                                         |

A `data` layer is `{ kind: 'data', mark: 'line' | 'area' | 'bar', stack?, x?, y: [{ column, axis?, color? }], splitBy?, rows? }`. Every data layer uses the same `x` column; when it is absent, every row draws at one x position. Every stacked series on an axis, bars and areas alike, stacks with the others in one stack, as Elastic Charts stacks Lens's series by axis, so stacked layers on one axis share one `stack` mode; Lens's automatic axis assignment formats a `percentage` layer's values as percentages and so usually gives it an axis of its own, and a materializer states the axis Lens drew. When layers come from different source tables, the tables are appended to `data` in layer order, each layer names its `[start, end)` row range, and each table's x field maps to the one x column, in one date encoding when it is a `date` column.

`axes.x.interval` is the bucket width in x units, milliseconds on a time axis, which a materializer reads from the aggregation that built the x column, as Kibana's `calculateMinInterval` does. A bucket is partial when it crosses an edge of `style.partialBuckets`, and an engine sizes bars by the interval, as Elastic Charts' `minInterval` does. The resolver has one rule for a bucket's width over a set of x values: the stated interval, unless it is wider than the smallest spacing between those x values, which is used then, as it is when the node states none. It applies the rule to each layer's x values for partial buckets, and to every drawn x value for the [time axis](#time-axis), so a chart whose layers share their x values has one bucket width, and one that mixes hourly and daily layers measures each layer's buckets by its own spacing and draws the axis by the smallest spacing among all their x values. A layer with a single x value and no stated interval has no bucket width, and its mark is partial only outside the range. Without a stated interval, the engine infers its own. It is a fixed width, so calendar months and years, and days across a daylight-saving change, are approximate, as `minInterval` is. It is ignored on an ordinal axis.

Reference lines sit at fixed values; annotations are points or ranges at fixed times. Both can carry a [glyph](core.md#glyphs) `icon`. Neither carries rows, so neither is ever selected.

A point annotation's `label` names it in its tooltip, under its time, and its `text` is drawn beside its marker, never in the tooltip. A materializer reproducing a Lens annotation whose name shows on the chart states that name as both. A range's `fill: 'outside'` leaves the plot clear and draws the range as a strip beside the x axis, outside the plot, as deep as the axis's tick marks and at least 8 px. An annotation with `hidden: true` is host state, such as an event a host lets a reader toggle: the resolver leaves it out of the Scene, so no renderer draws, lists or describes it.

A reference line's `textPosition` places its text and icon at one end of a `y` or `y2` line, as a vertical chart draws it: `left` at the plot's left edge, `right` at its right. On `auto`, the text sits away from the line's axis when the chart draws one y axis and beside it when it draws both, so it stays clear of the tick labels. An `x` line's text sits at its top end. A `horizontal` chart turns each placement with its axes.

Text, Markdown and Slack list the shown annotations and reference lines after the chart's summary, description and notes, and before its table ([Text, Markdown and Slack](rendering.md#text-markdown-and-slack)). On Slack, a chart Slack draws lists them instead, a bullet per annotation name, under it by default or above with `slack.annotations: 'above'` ([Charts Slack draws](rendering.md#charts-slack-draws)). The annotations come first, as one sentence in draw order: a point as its `label`, else its `text`, at its time, and a range as its `label` from its `from` to its `to`; an annotation with neither is its time or times alone. Times print in the x column's format, as the tooltips print them. The reference lines follow as one sentence: each as its `label` at its value, in the line's `format`, else its axis's; a line with no `label`, or one whose text is its value, as its value alone.

```text
Events: Deploy 1.42 at 02:00; Incident from 03:00 to 04:00.
Reference line: SLO at 80%.
```

## Annotations in the legend

Under `legend.annotations: 'show'`, the default, the legend lists each shown annotation that has a `label` after the series, in layer order: a point with its marker, its `icon` or the default marker, in its `color`, and a range with a band in its `color`. An entry whose kind, label, color and glyph match an earlier one is listed once, so a label repeated across events reads as one key. An annotation with no `label`, or `hidden`, stays out. Such an entry lets `legend.visibility: 'auto'` show the legend for a single series, so a marker has a key wherever the chart cannot be hovered: on the `html` surface drawn on a server, in `png` and `snapshot` images, and in print. `hide` lists the series alone.

Lens lists no annotation in its legend, so a materializer reproducing a Lens panel states `legend.annotations: 'hide'`.

## Partial buckets and the current time

`style.partialBuckets` is the queried time range. The plot beyond each edge is shaded, in EUI's `darkShade` at 20% opacity in the light scheme or `lightShade` at 60% in the dark, so a bucket that crosses either edge sits partly in the shade, and its tooltip notes that the bucket may hold partial data. The Scene flags each mark in such a bucket `partial`.

`style.currentTime` draws a 2 px line across the plot at that time, in EUI's `danger` color at 70% opacity, with no tooltip.

## Legend statistics

`legend.statistics` lists values computed for each series and shown beside its legend item, in the order the node names them. They show only on a `temporal` or `linear` x axis; on an `ordinal` one the legend shows none. Each prints in the y column's format, and a cell's own `display` text where the value is one cell, except `difference_percentage`, a percentage with one fraction digit. A value that is missing, or past the largest double, prints as missing.

| Statistic                                     | Value                                                                                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `first_value`, `last_value`                   | The series' value at the chart's first or last x position, across every series: its first row at the first, its last row at the last; missing where the series has no value there |
| `current_and_last_value`                      | `last_value`; while a reader hovers, an interactive renderer may show the value at the cursor instead                                                                             |
| `first_non_null_value`, `last_non_null_value` | The series' first or last value that is neither missing nor 0                                                                                                                     |
| `difference`                                  | `last_non_null_value` minus `first_non_null_value`                                                                                                                                |
| `difference_percentage`                       | `difference` over `last_non_null_value`                                                                                                                                           |
| `min`, `max`, `avg`, `median`                 | Over the series' values that are not missing                                                                                                                                      |
| `range`                                       | `max` minus `min`                                                                                                                                                                 |
| `total`                                       | The sum of the values that are not missing; 0 when there are none                                                                                                                 |
| `count`, `distinct_count`                     | How many values, and how many different values, are not missing                                                                                                                   |
| `variance`, `standard_deviation`              | The sample variance, with n − 1 degrees of freedom, and its square root; missing with fewer than two values                                                                       |

These are Kibana's legend statistics, as Elastic Charts computes them. On a `percentage` stack Kibana computes them over each value's share of its stack; Isomer computes them over the values.

A chart whose data layers hold no y value, with no rows or with every y cell missing, says "No results found" in place of the plot; its reference lines and annotations are not drawn.

A series key, for `colors.byKey` and `interactions.initial.hiddenSeries`, is the y column id without `splitBy`; with `splitBy` it is the split cell, which for a `date` column is the first row's cell among those showing one instant, prefixed by the y column id and ":" when the layer has more than one y column or more than one data layer has `splitBy`. Series that share a key, such as two layers plotting one y column, share its `colors.byKey` entry and hidden state. The y column id and the split cell are each a key part. A key part is the value as a string with each `\` and `:` preceded by `\`; a missing (null) cell is the key part `\null`, and a multivalue cell is `\` followed by the key part of its JSON text, such as `\["a"]`; no string produces either.

## Example

The fewest fields that validate and draw, one line over a time axis:

<!-- node-example -->

```ts
import type { XyChartNode } from '@elastic/isomer-primitives-charts/schema';

const requestsOverTime: XyChartNode = {
  type: 'xyChart',
  data: {
    columns: [
      { id: 'time', label: '@timestamp', type: 'date', role: 'dimension' },
      {
        id: 'count',
        label: 'Count of records',
        type: 'number',
        role: 'metric',
      },
    ],
    rows: [
      ['2026-11-03T00:00:00Z', 120],
      ['2026-11-03T01:00:00Z', 98],
      ['2026-11-03T02:00:00Z', 143],
    ],
  },
  layers: [{ kind: 'data', mark: 'line', x: 'time', y: [{ column: 'count' }] }],
};
```

A typical panel, hourly bars stacked by status with a color per series, a legend below, and marks, series and a time range a reader can select:

<!-- node-example -->

```ts
import type { XyChartNode } from '@elastic/isomer-primitives-charts/schema';

const responsesByStatus: XyChartNode = {
  type: 'xyChart',
  title: 'Responses by status',
  data: {
    columns: [
      {
        id: 'time',
        label: '@timestamp per hour',
        type: 'date',
        role: 'dimension',
        format: {
          kind: 'date',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'UTC',
        },
      },
      {
        id: 'status',
        label: 'response.code',
        type: 'string',
        role: 'dimension',
      },
      {
        id: 'count',
        label: 'Count of records',
        type: 'number',
        role: 'metric',
      },
    ],
    rows: [
      ['2026-11-03T00:00:00Z', '200', 802],
      ['2026-11-03T00:00:00Z', '404', 41],
      ['2026-11-03T01:00:00Z', '200', 911],
      ['2026-11-03T01:00:00Z', '404', 37],
    ],
  },
  layers: [
    {
      kind: 'data',
      mark: 'bar',
      stack: 'stacked',
      x: 'time',
      y: [{ column: 'count' }],
      splitBy: 'status',
    },
  ],
  axes: {
    x: { scale: 'temporal', interval: 3600000 },
    y: { title: 'Requests' },
  },
  colors: {
    byKey: {
      '200': { light: '#54B399', dark: '#54B399' },
      '404': { light: '#D6BF57', dark: '#D6BF57' },
    },
  },
  legend: { position: 'bottom' },
  interactions: {
    select: ['datum', 'series'],
    brush: { column: 'time' },
  },
};
```

Rules:

- Every column reference names a column in `data.columns`.
- On a continuous x scale, stated or inferred from the x column type, each non-missing x cell is a finite number for `linear`, or epoch milliseconds or an ISO 8601 date-time with a UTC offset for `temporal`.
- The `x`, `y` and `splitBy` columns are not `multivalue`.
- A `date` column holds one encoding: every non-missing value is epoch milliseconds, or every one is an ISO 8601 date-time.
- A `y` column is a `number` column.
- A layer's `rows` is a `[start, end)` range within `data.rows`, with `start` at most `end`.
- Only `bar` and `area` layers stack.
- Stacked layers with series on one axis share one `stack` mode: every stacked series on an axis stacks together, as Lens stacks them.
- A layer lists each `y` column once.
- Each `legend.statistics` entry appears once.
- At most 100 layers, as Kibana allows.
- The data layers draw at most twice the values `data` holds: summed over data layers, `y` entries times the rows each reads is at most 2 × `data.columns` × `data.rows`, so one column can draw as bars and a line.
- At least one layer is a `data` layer.
- Every data layer uses the same x column; absent means every row draws at one x position.
- An annotation range's `from` is not after its `to`.
- A time written as a string is an ISO 8601 date-time with a UTC offset, such as `2026-11-03T00:30:00Z`, as a `date` cell is.
- A `custom` axis domain has `min` below `max`, and on a `log` y axis each bound above zero. A y axis states `min`, `max` or both; an x axis states both.
- A `brush` column is a `date` or `number` column used as `x` by at least one `data` layer.
- Emphasis rows are indexes into `data.rows`.

## Time axis

On a vertical chart with a `temporal` x scale, the x axis draws two rows of labels: minor labels beside the plot (`14:00`, `3rd`, `Nov`) over major labels that name each day, month or year (`November 3, 2026`). The engine picks and labels those ticks, as Elastic Charts' multi-layer time axis does for Lens, from four things the node and the resolve options state, and nothing else, which the Scene's x axis carries. A materializer reproducing a Lens panel states them as Lens hands them to Elastic Charts (`expression_xy/public/components/xy_chart.tsx` and `x_domain.tsx`):

| What                  | State it as                                                                                       | From Lens                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A time axis           | `axes.x.scale: 'temporal'`, and `orientation: 'vertical'`                                         | Lens's x scale is `time` (`isTimeChart`: a date histogram x). A date x that Lens draws on an `ordinal` scale states `ordinal`. Horizontal bars (`orientation: 'horizontal'`) get no multi-layer axis, in Lens or here: their ticks print in the x column's format, to which the materializer maps Lens's x formatter (`dateFormat:scaled`) |
| The domain            | `axes.x.domain: { kind: 'custom', min, max }`                                                     | `getXDomain`'s `extendedDomain` (`Settings.xDomain`), unchanged: with lines and areas, `max` is already one bucket past the last; with bars it is not, and Elastic Charts adds the bucket. Without a domain, the axis spans the drawn x values, as Elastic Charts does when Lens passes `NaN` bounds                                       |
| The bucket            | `axes.x.interval`, in milliseconds                                                                | `extendedDomain.minInterval`: for calendar units (`d`, `w`, `M`, `y`), `getAdjustedInterval`'s value, not the nominal one. A stated interval wider than the drawn x values' smallest spacing yields to that spacing, as `minInterval` does and as partial buckets do                                                                       |
| The zone and language | The x column format's `timeZone`, else `resolveChart`'s `timeZone`; and `resolveChart`'s `locale` | `dateFormat:tz`, resolved to an IANA zone (`Browser` becomes the viewer's zone), which Lens gives each series as `timeZone`; and `i18n.getLocale()`, which Lens gives `Settings.locale`                                                                                                                                                    |

The x column's own date format does not change the axis labels, nor do `dateFormat:scaled` or `dateFormat:dow`: Elastic Charts labels a multi-layer axis with its own `Intl` formats, and Lens passes no `dow`, so weeks start on Monday. The column's format still prints table cells, tooltips, selections and the annotation times in the chart's text. `axes.x.labelOrientation` does not apply either: the labels draw level, as Lens passes its multi-layer axis no `labelsOrientation`.

A chart with a single x value states `axes.x.interval`: without it nothing tells the bucket's width, so the axis draws one row in the x column's format, at `labelOrientation`, as it does when the bucket is more than 5% wider than a decade or the axis spans more than 50 decades, which Elastic Charts' time rasters cannot label.

## Build from series

Data often arrives as named series, each with its own `{ x, y }` points, while an `xyChart` takes a table with one row per x value and one column per series. `xyChartFromSeries`, from `@elastic/isomer-primitives-charts/schema`, does that conversion and returns a node that validates, with a [`losses`](core.md#losses) entry for each thing it leaves out or approximates:

```ts
import { xyChartFromSeries } from '@elastic/isomer-primitives-charts/schema';

const node = xyChartFromSeries({
  title: 'Latency',
  axis: 'time',
  mark: 'line',
  format: { kind: 'duration', input: 'milliseconds' },
  series: [
    { name: 'p50', points: [{ x: '2026-11-03T00:00:00Z', y: 12 }] },
    { name: 'p99', points: [{ x: '2026-11-03T00:00:00Z', y: 80 }] },
  ],
  annotations: [{ at: '2026-11-03T00:00:00Z', label: 'Deploy' }],
});
```

| Option                 | What it is                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `series`               | At least one `{ name, points, color? }`. Each is a `number` y column, `series0`, `series1` and so on, labelled `name`, in order                        |
| `axis`                 | `time` reads each x as a time; `category` reads it as text                                                                                             |
| `mark`                 | `line`, `area` or `bar`. Absent means `line`                                                                                                           |
| `stack`                | `stacked` or `percentage`, for `bar` and `area`. A `line` stays unstacked, with a loss                                                                 |
| `format`               | The [`PortableFormat`](core.md#portableformat) every y column prints in                                                                                |
| `xFormat`              | The x column's format                                                                                                                                  |
| `xLabel`               | The label of the x column, whose id is `x`. Absent means `Time` on a time axis, else `Category`, including when a `time` axis falls back to categories |
| `annotations`          | `{ at, to?, label?, color?, icon? }`: a `point` at `at`, or a `range` from `at` to `to`, in either order                                               |
| `title`, `description` | As the [chart core](core.md) states them                                                                                                               |

On a `time` axis, an x is epoch milliseconds or an ISO 8601 date or date-time, read as UTC when it states no offset, and the rows are sorted by time. A point at no time is left out. When no x is a time, the axis draws categories instead, and annotations, which mark times, are left out. On a `category` axis, the rows keep the order their x values first appear in. A series with no point at an x has `null` there; a point that repeats an x in its series replaces the earlier one, and a y that is not a finite number is `null`. A range that does not end at a time is marked as a point at its start.

The node has one `data` layer, an `annotations` layer when there are events, and `axes.x.scale`. Deciding which series a chart holds, and naming the chart and its series, stays with the host, as do the options the helper does not set, such as `legend` or `slack`, which a host spreads onto the node. With no series, it throws a `RangeError`.
