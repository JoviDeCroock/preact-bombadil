import { untracked } from '@preact/signals-core';
import {
  choose,
  type ActionMap,
  type Property,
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
type Domains<M> = {
  [K in keyof Methods<M>]?:
    false | readonly (readonly [...Extract<Methods<M>[K], unknown[]>])[];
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
  const inputs = new Map<string, false | readonly unknown[][]>(
    Object.entries(options.inputs ?? {})
  );
  const when = new Map<string, (model: M) => boolean>(Object.entries(options.when ?? {}));
  return defineModel<M, Commands<M>>({
    create,
    settle,
    actions(model) {
      const discovered = methods(model);
      for (const key of [...inputs.keys(), ...when.keys()]) {
        if (!discovered.has(key)) throw new Error('Unknown model method: ' + key);
      }
      const actions: ActionMap = Object.create(null);
      for (const [name, method] of discovered) {
        const domain = inputs.get(name);
        if (domain === false) continue;
        if (domain === undefined && method.length)
          throw new Error('Provide inputs.' + name + ' or set it to false');
        if (
          domain !== undefined &&
          (!Array.isArray(domain) || !domain.length || !domain.every(Array.isArray))
        )
          throw new Error(
            'Expected a non-empty list of argument tuples for inputs.' + name
          );
        const enabled = when.get(name);
        if (enabled && !enabled(model)) continue;
        actions[name] = domain
          ? choose(domain, args => Reflect.apply(method, model, args))
          : () => Reflect.apply(method, model, []);
      }
      return actions as Commands<M>;
    },
    properties: {
      signalsHealthy: model => inspect(model, allowNonFinite),
      ...properties
    }
  });
}
