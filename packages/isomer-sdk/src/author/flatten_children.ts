/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  Children,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';

import { IsomerError } from '../composition/error';

import { isAuthorComponent } from './jsx';

/** How many components and primitives deep a function component may sit. */
const MAX_COMPONENT_DEPTH = 64;

/** The level each flattened element sits at. `Children.toArray` clones, so no element has two. */
const levels = new WeakMap<ReactElement, number>();

/** The level of what `element`, which {@link flattenChildren} returned, holds in its children and props. */
export const levelInside = (element: ReactElement): number =>
  (levels.get(element) ?? 1) + 1;

export const isAuthorElement = (value: unknown): value is ReactElement =>
  isValidElement(value) && isAuthorComponent(value.type);

/**
 * React children as a flat array of text and authoring elements, with fragments
 * inlined and function components replaced by what they return.
 */
export const flattenChildren = (children: unknown, level = 1): ReactNode[] => {
  const list = listChildren(children);
  if (list.some(isPromiseLike)) {
    throw new IsomerError(
      'EXPECTED_JSX_ELEMENT',
      'Expected an Isomer JSX element but received a promise. toComposition is synchronous; await the data first.'
    );
  }
  return toReactNodes(list).flatMap((child) => {
    if (!isValidElement(child)) {
      return [child];
    }
    if (child.type === Fragment) {
      const { children: nested } = child.props as { children?: ReactNode };
      return flattenChildren(nested, level);
    }
    if (isAuthorComponent(child.type)) {
      levels.set(child, level);
      return [child];
    }
    return flattenChildren(callComponent(child, level), level + 1);
  });
};

/** Nested arrays, fragments and other iterables, reading a one-shot iterator once. */
const listChildren = (children: unknown): unknown[] => {
  const list: unknown[] = [];
  const visit = (value: unknown): void => {
    if (isValidElement(value) && value.type === Fragment) {
      visit((value.props as { children?: ReactNode }).children);
    } else if (
      typeof value === 'object' &&
      value !== null &&
      Symbol.iterator in value &&
      !isPromiseLike(value)
    ) {
      for (const child of value as Iterable<unknown>) {
        visit(child);
      }
    } else {
      silencePromises([value]);
      list.push(value);
    }
  };
  visit(children);
  return list;
};

const toReactNodes = (list: readonly unknown[]): ReactNode[] => {
  try {
    return Children.toArray(list as ReactNode[]);
  } catch (cause) {
    throw new IsomerError(
      'EXPECTED_JSX_ELEMENT',
      'Expected an Isomer JSX element.',
      { cause }
    );
  }
};

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Partial<PromiseLike<unknown>>).then === 'function';

const ignore = () => {};

/** Whether `values` holds a promise. Handles every rejection, since an unhandled one ends a Node process. */
const silencePromises = (values: readonly unknown[]): boolean => {
  const promises = values.filter(isPromiseLike);
  for (const promise of promises) {
    promise.then(ignore, ignore);
  }
  return promises.length > 0;
};

/** What `element`'s function component returns, as a list. */
const callComponent = (element: ReactElement, level: number): unknown[] => {
  const component: unknown = element.type;
  if (!isFunctionComponent(component)) {
    throw new IsomerError(
      'EXPECTED_AUTHOR_COMPONENT',
      describeUncallable(component)
    );
  }
  const name = componentName(component);
  if (level > MAX_COMPONENT_DEPTH) {
    throw new IsomerError(
      'AUTHOR_COMPONENT_FAILED',
      `<${name}> is more than ${MAX_COMPONENT_DEPTH} levels deep; does it render itself?`
    );
  }

  let returned: unknown[];
  try {
    returned = listChildren(component(element.props));
  } catch (cause) {
    if (isIsomerError(cause)) {
      throw cause;
    }
    silencePromises([cause]);
    throw new IsomerError(
      'AUTHOR_COMPONENT_FAILED',
      `<${name}> threw: ${messageOf(cause)}. toComposition calls components as plain functions, so hooks and context are unavailable.`,
      { cause }
    );
  }
  if (returned.some(isPromiseLike)) {
    throw new IsomerError(
      'AUTHOR_COMPONENT_FAILED',
      `<${name}> returned a promise. toComposition is synchronous; await its data first and pass it as props.`
    );
  }
  return returned;
};

type FunctionComponent = (props: unknown) => unknown;

const isClassComponent = (component: unknown): boolean =>
  typeof component === 'function' &&
  Boolean(
    (component.prototype as { isReactComponent?: unknown } | undefined)
      ?.isReactComponent
  );

const isFunctionComponent = (
  component: unknown
): component is FunctionComponent =>
  typeof component === 'function' && !isClassComponent(component);

const errorField = (error: unknown, field: 'message' | 'name'): unknown =>
  typeof error === 'object' && error !== null
    ? (error as Partial<Error>)[field]
    : undefined;

const isIsomerError = (error: unknown): boolean =>
  errorField(error, 'name') === 'IsomerError';

const messageOf = (error: unknown): string =>
  String(errorField(error, 'message') ?? error).replace(/\.$/, '');

/** The fields React's component objects and functions name themselves by. */
interface NamedComponent {
  $$typeof?: symbol;
  displayName?: unknown;
  name?: unknown;
  /** What `memo` wraps. */
  type?: unknown;
  /** What `forwardRef` wraps. */
  render?: unknown;
}

const componentName = (component: unknown): string => {
  if (
    (typeof component !== 'function' && typeof component !== 'object') ||
    component === null
  ) {
    return 'Anonymous';
  }
  const { displayName, name, type, render } = component as NamedComponent;
  const own = [displayName, name].find(
    (value) => typeof value === 'string' && value !== ''
  );
  return (own as string | undefined) ?? componentName(type ?? render);
};

const WRAPPERS: Readonly<Record<string, string>> = {
  'react.forward_ref': 'React.forwardRef',
  'react.lazy': 'React.lazy',
  'react.memo': 'React.memo',
};

const BUILT_INS: Readonly<Record<string, string>> = {
  'react.profiler': 'Profiler',
  'react.strict_mode': 'StrictMode',
  'react.suspense': 'Suspense',
};

const CONTEXTS: ReadonlySet<string> = new Set([
  'react.consumer',
  'react.context',
  'react.provider',
]);

/** Why `toComposition` cannot call an element's `type`. */
const describeUncallable = (component: unknown): string => {
  if (typeof component === 'string') {
    return `<${component}> is an HTML tag; use the pack's components.`;
  }
  if (isClassComponent(component)) {
    return `<${componentName(component)}> is a class component; pass a plain function component.`;
  }
  const kind =
    typeof component === 'symbol'
      ? component.description
      : (component as NamedComponent | null | undefined)?.$$typeof?.description;
  if (kind !== undefined) {
    if (WRAPPERS[kind]) {
      return `<${componentName(component)}> is wrapped in ${WRAPPERS[kind]}; pass the plain function component.`;
    }
    if (BUILT_INS[kind]) {
      return `<${BUILT_INS[kind]}> has no effect in a composition; remove it.`;
    }
    if (CONTEXTS.has(kind)) {
      return 'React context is unavailable in toComposition; pass the value as props.';
    }
  }
  return 'Expected an Isomer authoring component.';
};
