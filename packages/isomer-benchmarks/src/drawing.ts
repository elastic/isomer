/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const drawingHasContent = (drawing: unknown): boolean => {
  if (
    drawing === null ||
    drawing === undefined ||
    typeof drawing === 'boolean'
  ) {
    return false;
  }
  if (typeof drawing === 'string') {
    return drawing.length > 0;
  }
  if (Array.isArray(drawing)) {
    return drawing.some(drawingHasContent);
  }
  if (
    typeof drawing === 'object' &&
    'type' in drawing &&
    drawing.type === Symbol.for('react.fragment') &&
    'props' in drawing
  ) {
    const { props } = drawing;
    return (
      typeof props === 'object' &&
      props !== null &&
      'children' in props &&
      drawingHasContent(props.children)
    );
  }
  return (
    typeof drawing === 'number' ||
    typeof drawing === 'bigint' ||
    typeof drawing === 'object'
  );
};
