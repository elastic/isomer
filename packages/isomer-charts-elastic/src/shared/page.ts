/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What Elastic Charts' stylesheet expects of its page, which EUI's global
 * styles give it in Kibana: the rules `renderChart`'s docs list, for a page
 * or shadow root without them. They go after Elastic Charts' stylesheet.
 */
export const ELASTIC_CHARTS_HOST_RULES = `
.echChart {
  font: 400 14px/1.1428571429 Inter, BlinkMacSystemFont, Helvetica, Arial, sans-serif;
}
:where(.echChart) *,
:where(.echChart) *::before,
:where(.echChart) *::after {
  box-sizing: border-box;
}
:where(.echChart) :is(ul, li, h2, p, figure) {
  margin: 0;
  padding: 0;
  list-style: none;
}
.echChart :is(.echLegendItem__label, .echLegendItem__legendValue, .echLegendTable__cell, .echLegend__legendValue, .echReactiveChart_noResults) {
  font-size: 12px;
}
`;

/**
 * Elastic Charts' component styles for each color mode, as module paths, which leave the page's own `html` and
 * `body` alone, then {@link ELASTIC_CHARTS_HOST_RULES}: the form an Isomer Studio config's `stylesheetFiles` takes.
 */
export const ELASTIC_CHARTS_STYLESHEET_FILES = [
  {
    light: '@elastic/charts/theme_only_light.css',
    dark: '@elastic/charts/theme_only_dark.css',
  },
  { css: ELASTIC_CHARTS_HOST_RULES },
] as const;
