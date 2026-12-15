/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const COLOR = String.raw`#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?\b|rgba?\([^)]*\)`;
const TOKEN = /<[^>]*>|[^<]+/g;
const ATTRIBUTE = /([\w:-]+)="([^"]*)"/g;
const STYLE_COLOR = new RegExp(String.raw`([a-z-]+):(${COLOR})`, 'g');

const colorsIn = (text: string): string[] =>
  text.match(new RegExp(COLOR, 'g')) ?? [];
const maskColors = (text: string): string =>
  text.replace(new RegExp(COLOR, 'g'), '#');

const ONE_COLOR = new RegExp(`^(?:${COLOR})$`);

/** `style` values paired declaration by declaration, or `undefined` when a color sits anywhere but after a property's colon. */
const mergeStyle = (light: string, dark: string): string | undefined => {
  const lightDeclared = [...light.matchAll(STYLE_COLOR)];
  const darkDeclared = [...dark.matchAll(STYLE_COLOR)];
  const complete =
    lightDeclared.length === colorsIn(light).length &&
    darkDeclared.length === colorsIn(dark).length &&
    lightDeclared.length === darkDeclared.length &&
    lightDeclared.every(
      ([, property], at) => property === darkDeclared[at]![1]
    );
  if (!complete) {
    return undefined;
  }
  let at = 0;
  return light.replace(
    STYLE_COLOR,
    (declaration, property: string, color: string) => {
      const darkColor = darkDeclared[at++]![2]!;
      return darkColor === color
        ? declaration
        : `${declaration};${property}:light-dark(${color},${darkColor})`;
    }
  );
};

/** One start tag drawn in both schemes, or `undefined` when they differ by more than a lone color per attribute. */
const mergeTag = (light: string, dark: string): string | undefined => {
  if (maskColors(light) !== maskColors(dark)) {
    return undefined;
  }
  const darkAttributes = new Map(
    [...dark.matchAll(ATTRIBUTE)].map(([, name, value]) => [name, value])
  );
  const declarations: string[] = [];
  let mergeable = true;
  const merged = light.replace(
    ATTRIBUTE,
    (attribute, name: string, value: string) => {
      const darkValue = darkAttributes.get(name) ?? value;
      if (darkValue === value) {
        return attribute;
      }
      if (name === 'style') {
        const style = mergeStyle(value, darkValue);
        mergeable &&= style !== undefined;
        return `style="${style ?? value}"`;
      }
      if (!ONE_COLOR.test(value) || !ONE_COLOR.test(darkValue)) {
        mergeable = false;
        return attribute;
      }
      declarations.push(`${name}:light-dark(${value},${darkValue})`);
      return attribute;
    }
  );
  if (!mergeable) {
    return undefined;
  }
  if (declarations.length === 0) {
    return merged;
  }
  const rule = declarations.join(';');
  return /\sstyle="/.test(merged)
    ? merged.replace(
        /\sstyle="([^"]*)"/,
        (_, value: string) => ` style="${value};${rule}"`
      )
    : merged.replace(/(\/?>)$/, ` style="${rule}"$1`);
};

/**
 * Merges one chart's static markup drawn for `light` and for `dark` into markup that follows the
 * page's `color-scheme`. Each color that differs becomes `light-dark(light, dark)` in a `style`
 * declaration, after the literal light value, which stays for a consumer that lacks `light-dark()`.
 * Returns `light` unchanged when the two differ in anything but color.
 */
export const mergeLightDark = (light: string, dark: string): string => {
  const lightTokens = light.match(TOKEN) ?? [];
  const darkTokens = dark.match(TOKEN) ?? [];
  if (lightTokens.length !== darkTokens.length) {
    return light;
  }
  const merged: string[] = [];
  for (const [at, token] of lightTokens.entries()) {
    const darkToken = darkTokens[at]!;
    if (token === darkToken) {
      merged.push(token);
      continue;
    }
    const tag = token.startsWith('<') ? mergeTag(token, darkToken) : undefined;
    if (tag === undefined) {
      return light;
    }
    merged.push(tag);
  }
  return merged.join('');
};
