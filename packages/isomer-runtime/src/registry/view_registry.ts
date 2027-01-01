/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type CheckedValidationResult,
  checkInputBudget,
  type Composition,
  formatValidationErrors,
  formatZodIssues,
  type InputBudget,
  ISOMER_ERROR_CODES,
  IsomerError,
  type PrimitiveNode,
  type ValidationError,
  type ValidationResult,
} from '@elastic/isomer-sdk';
import { z, type ZodType } from 'zod';

/** A JSON Schema document, as the authoring schema and a view's `inputSchema` are projected. */
export type JsonSchema = Record<string, unknown>;
/** The record a host passes to {@link ViewRegistry.request}, and `build`'s input when the view declares no schema. */
export type ViewInput = Record<string, unknown>;

/**
 * Thrown by {@link ViewRegistry.request} when `checkInputBudget` refuses the
 * input or it fails the view's Zod `input` schema. `errors` are the same
 * `ValidationError`s composition validation returns.
 *
 * Identify it with {@link isRegisteredViewInputError}, never `instanceof`.
 */
export class RegisteredViewInputError extends Error {
  readonly code = ISOMER_ERROR_CODES.VIEW_INPUT_INVALID;
  /** Id of the view whose input failed validation. */
  readonly viewId: string;
  readonly errors: ValidationError[];

  constructor(viewId: string, errors: ValidationError[]) {
    super(
      `Invalid input for view "${viewId}":\n  ${
        formatValidationErrors(errors).join('\n  ') || '(no detail)'
      }`
    );
    this.name = 'RegisteredViewInputError';
    this.viewId = viewId;
    this.errors = errors;
  }
}

/**
 * Whether `error` is a {@link RegisteredViewInputError} from any copy of the
 * runtime: its `name` is `RegisteredViewInputError`, its `code`
 * `VIEW_INPUT_INVALID`, its `message` and `viewId` strings, and its `errors`
 * an array.
 */
export const isRegisteredViewInputError = (
  error: unknown
): error is RegisteredViewInputError => {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const fields = error as Record<string, unknown>;
  return (
    fields.name === 'RegisteredViewInputError' &&
    fields.code === ISOMER_ERROR_CODES.VIEW_INPUT_INVALID &&
    typeof fields.message === 'string' &&
    typeof fields.viewId === 'string' &&
    Array.isArray(fields.errors)
  );
};

/**
 * A known-good input for a view, such as a fixture, that a host can list and
 * request: the Studio's view page offers them in a picker.
 */
export interface ViewExample {
  /** Unique within the view. */
  name: string;
  /** Heading the example is listed under, e.g. where a run stands. */
  group?: string;
  /** The record to pass to {@link ViewRegistry.request}. */
  input: ViewInput;
}

/** What a view's `build` receives. */
export interface ViewBuildArgs<THostContext, TInput> {
  /** Whatever the host passes to `request`: a session, a request, a services bundle. */
  context: THostContext;
  /** The input budget's plain copy of the host's record, parsed through the view's `input` schema when it declares one. */
  input: TInput;
}

/** A view registered with a {@link ViewRegistry}, as {@link defineView} builds it. */
export interface RegisteredView<
  THostContext = unknown,
  TInput = ViewInput,
  TNode extends PrimitiveNode = PrimitiveNode,
> {
  /** Unique key within the registry. */
  id: string;
  /** Display name shown to hosts and agents. */
  title: string;
  /** Longer summary of what the view shows. */
  description: string;
  /** Natural-language queries this view should match, for host-side search and routing. */
  answers: string[];
  /**
   * Zod schema for the view's input. When present, `registry.request` parses
   * the input through it before `build` runs (throwing
   * {@link RegisteredViewInputError} on failure) and derives the summary's
   * `inputSchema` from it. When absent, `build` receives the input budget's
   * plain copy of the record.
   */
  input?: ZodType<TInput>;
  /**
   * Known-good inputs, checked at `register` as a request's input is and refused when JSON can't express them.
   * Throws {@link RegisteredViewInputError} on one that fails, or {@link IsomerError} (`DUPLICATE_VIEW_EXAMPLE`) on a repeated `name`.
   */
  examples?: readonly ViewExample[];
  /**
   * Builds the view's composition. Method syntax on purpose: parameter
   * bivariance lets a view typed for its own input sit in a list typed for
   * `unknown`, such as `IsomerRuntimeOptions.views`.
   */
  build(
    args: ViewBuildArgs<THostContext, TInput>
  ): Composition<TNode> | Promise<Composition<TNode>>;
}

/** Options for {@link defineView}: a {@link RegisteredView} with `description` optional. */
export interface DefineViewOptions<
  THostContext,
  TInput,
  TNode extends PrimitiveNode = PrimitiveNode,
> extends Omit<RegisteredView<THostContext, TInput, TNode>, 'description'> {
  /** Longer summary; defaults to `title` when omitted. */
  description?: string;
}

/** Metadata for a registered view, as returned by {@link ViewRegistry.list} / `get`. */
export interface RegisteredViewSummary {
  /** Unique key within the registry. */
  id: string;
  /** Display name shown to hosts and agents. */
  title: string;
  /** Longer summary of what the view shows. */
  description: string;
  /** Natural-language queries this view should match, for host-side search and routing. */
  answers: string[];
  /** JSON Schema for the view's input, derived from its Zod schema when present. */
  inputSchema?: JsonSchema;
  /** The view's examples, as the input budget's plain copies; absent when it declares none. */
  examples?: ViewExample[];
}

/** Result of {@link ViewRegistry.request}: the built composition plus its validation result. */
export interface ViewResponse<TNode extends PrimitiveNode = PrimitiveNode> {
  /** Summary of the requested view. */
  view: RegisteredViewSummary;
  /** The copy of the built composition that `validation` checked, or the built value when the input budget or the schema refused it. */
  composition: Composition<TNode>;
  /** Result of validating `composition`. */
  validation: ValidationResult;
}

/** What {@link ViewRegistry.register} demands of a view whose context the registry's does not satisfy. */
interface ViewContextMismatch<THostContext, TViewContext> {
  'the registry passes this context to build, which the view does not accept; build the runtime with createIsomerRuntimeFor<Context>()': {
    registry: THostContext;
    view: TViewContext;
  };
}

/** Registry of views, created by {@link createViewRegistry}. */
export interface ViewRegistry<
  THostContext = unknown,
  TNode extends PrimitiveNode = PrimitiveNode,
> {
  /**
   * Registers a view. Throws if `view.id` is already registered or an example fails.
   * Refuses, at compile time, a view whose context the registry's `THostContext`
   * does not satisfy, such as a typed view on a runtime built without `views`.
   */
  register: <TInput, TViewContext = THostContext>(
    view: RegisteredView<TViewContext, TInput, TNode> &
      ([THostContext] extends [TViewContext]
        ? unknown
        : ViewContextMismatch<THostContext, TViewContext>)
  ) => void;
  /** Lists summaries for all registered views. */
  list: () => RegisteredViewSummary[];
  /** Looks up a view's summary by id, or `undefined` if unregistered. */
  get: (id: string) => RegisteredViewSummary | undefined;
  /**
   * Checks `input` against the input budget and the view's schema (if any),
   * builds its composition, and validates the result. Throws
   * {@link RegisteredViewInputError} on refused or invalid input, or {@link IsomerError}
   * (`UNKNOWN_VIEW`) if `id` is unregistered.
   */
  request: (
    id: string,
    context: THostContext,
    input?: ViewInput
  ) => Promise<ViewResponse<TNode>>;
}

/**
 * Builds a {@link RegisteredView}, defaulting `description` to `title`.
 *
 * Declaring a Zod `input` lets TypeScript infer `build`'s `input` type from
 * the schema, so the two cannot disagree.
 */
export const defineView = <
  THostContext = unknown,
  TInput = ViewInput,
  TNode extends PrimitiveNode = PrimitiveNode,
>(
  options: DefineViewOptions<THostContext, TInput, TNode>
): RegisteredView<THostContext, TInput, TNode> => ({
  ...options,
  description: options.description ?? options.title,
});

/**
 * Creates a {@link ViewRegistry} that validates built compositions with
 * `validateComposition`.
 */
export const createViewRegistry = <
  THostContext = unknown,
  TNode extends PrimitiveNode = PrimitiveNode,
>(
  validateComposition: (
    composition: Composition<TNode>
  ) => CheckedValidationResult<TNode>,
  { inputBudget }: { inputBudget?: InputBudget } = {}
): ViewRegistry<THostContext, TNode> => {
  const views = new Map<string, RegisteredEntry<THostContext, TNode>>();

  return {
    register: (view) => {
      if (views.has(view.id)) {
        throw new IsomerError(
          'DUPLICATE_VIEW',
          `View "${view.id}" is already registered`
        );
      }
      views.set(view.id, {
        view: view as RegisteredView<THostContext, ViewInput, TNode>,
        summary: toSummary(view, inputBudget),
      });
    },
    list: () => [...views.values()].map(({ summary }) => summary),
    get: (id) => views.get(id)?.summary,
    request: async (id, context, input = {}) => {
      const entry = views.get(id);
      if (!entry) {
        throw new IsomerError('UNKNOWN_VIEW', `Unknown view "${id}"`);
      }
      const { view, summary } = entry;

      const checked = checkInputBudget(input, inputBudget);
      if (!checked.valid) {
        throw new RegisteredViewInputError(view.id, [checked.error]);
      }
      const plain = checked.value as ViewInput;
      const parsedInput = view.input
        ? validateAndParseInput(view.id, view.input, plain)
        : plain;

      const built = await view.build({ context, input: parsedInput });
      const { composition = built, ...validation } = validateComposition(built);
      return { view: summary, composition, validation };
    },
  };
};

/** A view with its summary, projected once so `list`/`get`/`request` never re-run `z.toJSONSchema`. */
interface RegisteredEntry<THostContext, TNode extends PrimitiveNode> {
  view: RegisteredView<THostContext, ViewInput, TNode>;
  summary: RegisteredViewSummary;
}

const validateAndParseInput = (
  viewId: string,
  schema: ZodType<unknown>,
  input: unknown
): never | ViewInput => {
  const result = schema.safeParse(input, { reportInput: true });
  if (!result.success) {
    throw new RegisteredViewInputError(
      viewId,
      formatZodIssues(result.error.issues)
    );
  }
  return result.data as ViewInput;
};

const checkExamples = <THostContext, TInput>(
  { id, input: schema, examples }: RegisteredView<THostContext, TInput>,
  inputBudget: InputBudget | undefined
): ViewExample[] => {
  const names = new Set<string>();
  return (examples ?? []).map(({ name, group, input }, index) => {
    if (names.has(name)) {
      throw new IsomerError(
        'DUPLICATE_VIEW_EXAMPLE',
        `View "${id}" has two examples named "${name}"`
      );
    }
    names.add(name);

    const at = (errors: ValidationError[]): ValidationError[] =>
      errors.map((error) => ({
        ...error,
        path: `examples[${index}].input${error.path ? `.${error.path}` : ''}`,
      }));
    const checked = checkInputBudget(input, inputBudget);
    if (!checked.valid) {
      throw new RegisteredViewInputError(id, at([checked.error]));
    }
    // Hosts list and edit examples as JSON; the budget admits a bigint, which JSON can't write.
    try {
      JSON.stringify(checked.value);
    } catch {
      throw new RegisteredViewInputError(
        id,
        at([{ path: '', message: 'must be expressible as JSON' }])
      );
    }
    if (schema) {
      const result = schema.safeParse(checked.value, { reportInput: true });
      if (!result.success) {
        throw new RegisteredViewInputError(
          id,
          at(formatZodIssues(result.error.issues))
        );
      }
    }
    return {
      name,
      ...(group === undefined ? {} : { group }),
      input: checked.value as ViewInput,
    };
  });
};

const toSummary = <THostContext, TInput>(
  view: RegisteredView<THostContext, TInput>,
  inputBudget: InputBudget | undefined
): RegisteredViewSummary => {
  const examples = checkExamples(view, inputBudget);
  const summary: RegisteredViewSummary = {
    id: view.id,
    title: view.title,
    description: view.description,
    answers: view.answers,
  };

  if (view.input) {
    summary.inputSchema = toInputJsonSchema(view.input);
  }
  if (examples.length) {
    summary.examples = examples;
  }

  return summary;
};

// `z.globalRegistry` is where `.describe()` writes; `io: 'input'` keeps a
// `.default()` field optional, as a caller may omit it.
const toInputJsonSchema = (schema: ZodType<unknown>): JsonSchema =>
  z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io: 'input',
    metadata: z.globalRegistry,
    reused: 'inline',
    cycles: 'ref',
    unrepresentable: 'any',
  });
