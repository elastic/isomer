/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatValue } from '../format';
import type { SceneAxis, XyScene } from '../primitives/xy_chart/scene';

/** A tick an engine chose on a continuous axis, as the axis labels it: in its `tickFormat`, else its `format`. */
export const formatAxisValue = (
  { locale, timeZone }: Pick<XyScene, 'locale' | 'timeZone'>,
  { format, tickFormat }: Pick<SceneAxis, 'format' | 'tickFormat'>,
  value: number
): string => formatValue(value, tickFormat ?? format, { locale, timeZone });
