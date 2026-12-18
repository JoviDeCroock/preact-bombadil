import { untracked } from '@preact/signals-core';
import {
  choose,
  type ActionMap,
  type Property,
  type Json,
  type Awaitable,
  type Scope
} from '@preact-bombadil/core';
import { defineModel } from './index.js';

type Methods<M> = {
  [
    K in keyof M & string as M[K] extends (...args: never[]) => unknown ? K : never
  ]: M[K] extends (...args: infer P) => unknown ? P : never;
};
type RequiredInputs<M> = {
  [K in keyof Methods<M>]: [] extends Methods<M>[K] ? never : K;
}[keyof Methods<M>];
type Tuples<P> = readonly (readonly [...Extract<P, unknown[]>])[];
type Domains<M> = {
  [K in keyof Methods<M>]?:
    false | Tuples<Methods<M>[K]> | ((model: M) => Tuples<Methods<M>[K]>);
};
type Inputs<M> = [RequiredInputs<M>] extends [never]
  ? { inputs?: Domains<M> }
  : { inputs: Domains<M> & Required<Pick<Domains<M>, RequiredInputs<M>>> };

type Commands<M> = {
  [K in keyof Methods<M>]:
    | ([] extends Methods<M>[K] ? () => unknown : never)
    | ReturnType<typeof choose<Readonly<Methods<M>[K]>>>;
};

export type AutoModelOptions<M extends object> = {
  create: (scope: Scope) => Awaitable<M>;
  observe?: (model: M) => Json;
  /** Start these commands without blocking the next action on their returned promise. */
  background?: readonly (keyof Methods<NoInfer<M>>)[];
  actionTimeoutMs?: number;
  weights?: Readonly<Record<string, number>>;
  /** Require explicit domains even for zero-arity wrappers, using [[]] for no arguments. */
  explicitInputs?: boolean;
  when?: Partial<Record<keyof Methods<M>, (model: M) => boolean>>;
  properties?: Record<string, Property<M>>;
  settle?: (model: M) => Awaitable<unknown>;
  /** Allow Infinity/NaN sentinels while still checking computed reads. */
  allowNonFinite?: boolean;
} & Inputs<NoInfer<M>>;

// Don't invoke getters, follow prototype methods, or mistake signal internals for actions.
function methods(model: object) {
  return new Map(
    Object.entries(Object.getOwnPropertyDescriptors(model))
      .filter(([, d]) => d.enumerable && typeof d.value === 'function')
      .map(([name, d]) => [name, d.value as Function])
  );
}

function inspect(model: object, allowNonFinite: boolean) {
  const seenModel = new Set<object>();
  const seenValues = new Set<object>();
  let signals = 0;
  function visit(value: unknown, path: string, inside: boolean): string | undefined {
    if (inside && !allowNonFinite && typeof value === 'number' && !Number.isFinite(value))
      return path + ' is ' + String(value);
    const seen = inside ? seenValues : seenModel;
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if ('peek' in value && typeof value.peek === 'function' && 'value' in value) {
      signals++;
      let current;
      try {
        current = value.peek();
      } catch (error) {
        throw new Error('Reading ' + path + ' failed: ' + String(error), {
          cause: error
        });
      }
      return visit(current, path, true);
    }
    for (const [name, descriptor] of Object.entries(
      Object.getOwnPropertyDescriptors(value)
    )) {
      if (!descriptor.enumerable || !('value' in descriptor)) continue;
      const failure = visit(descriptor.value, path + '.' + name, inside);
      if (failure) return failure;
    }
  }
  const problem = untracked(() => visit(model, 'model', false));
  return (
    problem ?? (signals > 0 || 'No signals found. Expose a signal or use defineModel.')
  );
}

/** Discover top-level commands. createModel wrappers erase arity, so require
 * domains for parameterized methods at the TypeScript call site. */
export function autoModel<M extends object>(options: AutoModelOptions<M>) {
  const { create, settle, properties, allowNonFinite = false } = options;
  if (properties && Object.hasOwn(properties, 'signalsHealthy'))
    throw new Error('signalsHealthy is provided automatically');
  type Domain = readonly (readonly unknown[])[];
  const inputs = new Map<string, false | Domain | ((model: M) => Domain)>(
    Object.entries(options.inputs ?? {})
  );
  const when = new Map<string, (model: M) => boolean>(Object.entries(options.when ?? {}));
  const background = new Set<string>(options.background);
  const errors = new WeakMap<object, unknown>();
  return defineModel<M, Commands<M>>({
    create,
    actionTimeoutMs: options.actionTimeoutMs,
    weights: options.weights,
    settle,
    observe: options.observe,
    actions(model) {
      const discovered = methods(model);
      for (const key of [...inputs.keys(), ...when.keys(), ...background]) {
        if (!discovered.has(key)) throw new Error('Unknown model method: ' + key);
      }
      const actions: ActionMap = Object.create(null);
      for (const [name, method] of discovered) {
        const source = inputs.get(name);
        if (source === false) continue;
        if (source === undefined && (method.length || options.explicitInputs))
          throw new Error('Provide inputs.' + name + ' or set it to false');
        const enabled = when.get(name);
        if (enabled && !enabled(model)) continue;
        const dynamic = typeof source === 'function';
        const domain = dynamic ? source(model) : source;
        if (dynamic && Array.isArray(domain) && !domain.length) continue;
        if (
          source !== undefined &&
          (!Array.isArray(domain) || !domain.length || !domain.every(Array.isArray))
        )
          throw new Error(
            'Expected a non-empty list of argument tuples for inputs.' + name
          );
        const run = (args: readonly unknown[]) => {
          const result = Reflect.apply(method, model, args);
          if (!background.has(name)) return result;
          void Promise.resolve(result).catch(error => errors.set(model, error));
        };
        actions[name] = domain ? choose(domain, run) : () => run([]);
      }
      return actions as Commands<M>;
    },
    properties: {
      signalsHealthy: model => {
        if (errors.has(model)) throw errors.get(model);
        return inspect(model, allowNonFinite);
      },
      ...properties
    }
  });
}
