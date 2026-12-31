/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveCatalogEntry } from '@elastic/isomer-sdk';

import { example } from './examples';

/** Agent-facing catalog entry for {@link SlideWindowLayoutNode}. */
export const catalog = {
  type: 'slideWindowLayout',
  name: 'Window layout',
  group: 'Layouts',
  description:
    'One app window. Its body holds slide nodes, never a slideFrame or another slideWindowLayout.',
  purpose:
    'Show the reader where something appears, such as a terminal, a browser tab, a chat, or a Slack channel, by framing slide content in that app’s title bar.',
  useWhen: [
    'The place matters: output printed in a terminal, a message posted to a channel, a page at a URL.',
    'Two windows side by side in a slideSplitLayout compare how the same thing looks in two apps.',
  ],
  avoidWhen: [
    'The content is not tied to an app; show it directly with slideCode, slideTable, or slideTranscript.',
    'The window would hold another window; put the two side by side with slideSplitLayout.',
    'You want a real render of a slide on a surface; use slideRender.',
    'A terminal would only hold one command for the audience to run, not its output; use slideCommand.',
  ],
  example,
} satisfies PrimitiveCatalogEntry;
