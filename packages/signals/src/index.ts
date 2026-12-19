import { effect, untracked, type ReadonlySignal } from '@preact/signals-core';
import {
  afterMicrotasks,
  copyJson,
  pendingRequests,
  type Json,
  defineScenario,
  type Awaitable,
  type ActionMap,
  type Definition,
  type StepsFor,
  type Rules,
  type Scenario,
  type Scope
} from '@preact-bombadil/core';

export { autoModel, type AutoModelOptions } from './auto.js';

export {
  catalog,
  type CatalogOptions,
  check,
  choose,
  when,
  whenSettled,
  type Property,
  type PropertyCoverage,
  confirm,
  minimize,
  requests,
  fakeFetch,
  type FetchCall,
  type FetchOptions,
  type FetchRequest,
  clock,
  type ClockOptions,
  Violation,
  ScenarioError,
  InvalidStep,
  Unconfirmed,
  type CheckOptions,
  type Scope,
  type Step
} from '@preact-bombadil/core';

export interface ModelDefinition<
  T extends object,
  A extends ActionMap = ActionMap
> extends Rules<T, A> {
  create: (scope: Scope) => Awaitable<T>;
}

/** Tie an external model's lifetime to a component or model fixture. */
export function ownModel<T extends object>(scope: Scope, model: T): T {
  const dispose = Symbol.dispose in model ? model[Symbol.dispose] : undefined;
  if (typeof dispose === 'function') scope.onCleanup(() => dispose.call(model));
  return model;
}

/** Each attempt owns its model, including effects captured by createModel. */
export function defineModel<T extends object, A extends ActionMap = ActionMap>({
  create,
  settle,
  observe = observeSignals,
  ...rules
}: ModelDefinition<T, A>): Scenario<StepsFor<A>> & {
  readonly definition: Definition<T, A>;
} {
  const definition: Definition<T, A> = {
    ...rules,
    observe,
    async settle(model, step) {
      await settle?.(model, step);
      await afterMicrotasks();
    },
    async setup(scope) {
      return ownModel(scope, await create(scope));
    }
  };
  return Object.assign(defineScenario(definition), { definition });
}

// Project signals, JSON leaves and explicit request queues without invoking application getters.
// The general snapshot() helper also retains unrelated fixture data by reference.
function observeSignals(model: object): Json {
  const result: Record<string, Json> = Object.create(null);
  const seen = new Set<object>();
  function walk(value: unknown, path: string) {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    ) {
      result[path] = value;
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    const pending = pendingRequests(value);
    if (pending) {
      result[path + '.pending'] = copyJson(pending);
      return;
    }
    if (Array.isArray(value)) result[path + '.length'] = value.length;
    seen.add(value);
    if ('peek' in value && 'value' in value && typeof value.peek === 'function') {
      const current = value.peek();
      try {
        result[path || '$'] = copyJson(current);
      } catch (error) {
        throw new TypeError(
          'Signal ' + (path || '$') + ' needs a JSON projection. Provide observe(model).',
          { cause: error }
        );
      }
      return;
    }
    for (const [name, d] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (!d.enumerable || !('value' in d)) continue;
      const key = /^[a-zA-Z_$][\w$]*$/.test(name)
        ? (path ? '.' : '') + name
        : '[' + JSON.stringify(name) + ']';
      walk(d.value, path + key);
    }
  }
  untracked(() => walk(model, ''));
  if (!Object.keys(result).length)
    throw new Error('No signals found. Provide observe(model).');
  return result;
}

export type Snapshot<T> =
  T extends ReadonlySignal<infer V>
    ? V
    : T extends readonly unknown[]
      ? { [I in keyof T]: Snapshot<T[I]> }
      : T extends Date | RegExp | ReadonlyMap<unknown, unknown> | ReadonlySet<unknown>
        ? T
        : T extends object
          ? {
              [
                K in keyof T as K extends string
                  ? T[K] extends (...args: never[]) => unknown
                    ? never
                    : K
                  : never
              ]: Snapshot<T[K]>;
            }
          : T;

/** Project a model's enumerable signals without subscribing. Values are read by reference. */
export function snapshot<T extends object>(model: T): Snapshot<T> {
  const ancestors = new Set<object>();
  function visit(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value;
    if ('peek' in value && typeof value.peek === 'function' && 'value' in value)
      return value.peek();
    if (ancestors.has(value))
      throw new TypeError('Cyclic model, select a smaller set of signals');
    ancestors.add(value);
    let result: unknown;
    if (Array.isArray(value)) result = value.map(visit);
    else if (Object.prototype.toString.call(value) === '[object Object]') {
      result = Object.fromEntries(
        Object.entries(value)
          .filter(([, child]) => typeof child !== 'function')
          .map(([key, child]) => [key, visit(child)])
      );
    } else result = value;
    ancestors.delete(value);
    return result;
  }
  return untracked(() => visit(model)) as Snapshot<T>;
}

/** Read the result and status signals together, without starting a subscription. */
export function snapshotAsync<T>(
  source: ReadonlySignal<T> & {
    readonly pending: ReadonlySignal<boolean>;
    readonly settled: ReadonlySignal<boolean>;
    readonly failed: ReadonlySignal<boolean>;
    readonly error: ReadonlySignal<unknown>;
  }
) {
  return untracked(() => ({
    value: source.peek(),
    pending: source.pending.peek(),
    settled: source.settled.peek(),
    failed: source.failed.peek(),
    error: source.error.peek()
  }));
}

/** Capture what an effect actually sees, including the initial value and batch boundaries. */
export function record<T>(scope: Scope, read: () => T): readonly T[];
export function record<T>(scope: Scope, read: ReadonlySignal<T>): readonly T[];
export function record<T>(
  scope: Scope,
  read: (() => T) | ReadonlySignal<T>
): readonly T[] {
  const values: T[] = [];
  const stop = effect(() => {
    values.push(typeof read === 'function' ? read() : read.value);
  });
  scope.onCleanup(stop);
  return values;
}
