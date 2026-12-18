import { effect, untracked, type ReadonlySignal } from '@preact/signals-core';
import {
  defineScenario,
  type Awaitable,
  type Rules,
  type Scenario,
  type Scope
} from '@preact-bombadil/core';

export {
  check,
  choose,
  confirm,
  minimize,
  requests,
  Violation,
  type Step
} from '@preact-bombadil/core';

export interface ModelDefinition<T extends object> extends Rules<T> {
  create: (scope: Scope) => Awaitable<T>;
}

/** Each attempt owns its model, including effects captured by createModel. */
export function defineModel<T extends object>({
  create,
  ...rules
}: ModelDefinition<T>): Scenario {
  return defineScenario({
    ...rules,
    async setup(scope) {
      const model = await create(scope);
      const dispose = Symbol.dispose in model ? model[Symbol.dispose] : undefined;
      if (typeof dispose === 'function') {
        scope.onCleanup(() => dispose.call(model));
      }
      return model;
    }
  });
}

export type Snapshot<T> =
  T extends ReadonlySignal<infer V>
    ? V
    : {
        [
          K in keyof T as K extends string
            ? T[K] extends (...args: never[]) => unknown
              ? never
              : K
            : never
        ]: Snapshot<T[K]>;
      };

/** Project a model's enumerable signals without subscribing. Values are read by reference. */
export function snapshot<T extends object>(model: T): Snapshot<T> {
  const ancestors = new Set<object>();
  function visit(value: unknown): unknown {
    if (value === null || typeof value !== 'object')
      throw new TypeError('Expected a signal or a nested signal model');
    if ('peek' in value && typeof value.peek === 'function' && 'value' in value)
      return value.peek();
    if (ancestors.has(value))
      throw new TypeError('Cyclic model, select a smaller set of signals');
    ancestors.add(value);
    const entries = Object.entries(value)
      .filter(([, child]) => typeof child !== 'function')
      .map(([key, child]) => [key, visit(child)]);
    ancestors.delete(value);
    return Object.fromEntries(entries);
  }
  return untracked(() => visit(model)) as Snapshot<T>;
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
