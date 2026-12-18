export type Awaitable<T> = T | PromiseLike<T>;
export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type Step = string | readonly [name: string, input: Json];

type Execute = () => Awaitable<unknown>;

export interface Interaction {
  /** Native event target for browser drivers. Replay calls run instead. */
  target: unknown;
  run: Execute;
}

export type Action =
  Execute | Interaction | readonly Variant[] | false | null | undefined;

export type ActionMap = Record<string, Action>;
type NamedStep<Name extends string, Value> = Value extends readonly Variant<infer Input>[]
  ? readonly [Name, Input]
  : Value extends Execute | Interaction
    ? Name
    : never;

/** Keep action names and parameter arity when a scenario is imported directly. */
export type StepsFor<A extends ActionMap> = {
  [K in keyof A & string]: NamedStep<K, A[K]>;
}[keyof A & string];

export interface Variant<Input extends Json = Json> {
  input: Input;
  run: Execute;
  target?: unknown;
}

// Interfaces without a string index signature are also valid JSON objects.
type InputOf<V> = V extends Json
  ? V
  : V extends object
    ? { [K in keyof V]: InputOf<V[K]> }
    : never;

/** One action for each current input. The caller owns the domain, never the recorded input. */
export function choose<const V>(
  values: readonly V[],
  run: (value: V) => Awaitable<unknown>
): readonly Variant<InputOf<V>>[] {
  return values.map(value => {
    const input = copyJson(value) as InputOf<V>;
    return { input, run: () => run(copyJson(input) as V) };
  });
}

// JSON.stringify alone silently changes NaN, undefined, dates, and sparse arrays.
// Copy at the boundary so an action cannot mutate the recorded input.
export function copyJson(value: unknown, parents = new Set<object>()): Json {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value;
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0))
    return value;
  if (typeof value !== 'object' || parents.has(value))
    throw new TypeError('Expected an acyclic, lossless JSON input');
  if (Object.getOwnPropertySymbols(value).length)
    throw new TypeError('Expected JSON without symbol keys');
  parents.add(value);
  let result: Json;
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length)
      throw new TypeError('Expected a dense JSON array');
    result = Array.from(value, entry => copyJson(entry, parents));
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null)
      throw new TypeError('Expected a plain JSON object');
    result = Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, copyJson((value as Record<string, unknown>)[key], parents)])
    );
  }
  parents.delete(value);
  return result;
}

export function copyStep(step: Step): Step {
  if (typeof step === 'string') return step;
  if (!Array.isArray(step) || step.length !== 2 || typeof step[0] !== 'string') {
    throw new TypeError('Expected an action name or [name, input]');
  }
  return [step[0], copyJson(step[1])];
}

export interface Offer {
  step: Step;
  target?: unknown;
}

export function available(actions: Record<string, Action>): (Offer & { run: Execute })[] {
  const result: (Offer & { run: Execute })[] = [];
  for (const [name, action] of Object.entries(actions)) {
    if (action == null || action === false) continue;
    if (typeof action === 'function') {
      result.push({ step: name, run: action });
    } else if ('target' in action) {
      result.push({ step: name, run: action.run, target: action.target });
    } else {
      const seen = new Set<string>();
      for (const { input, run, target } of action) {
        const value = copyJson(input);
        const key = JSON.stringify(value);
        if (seen.has(key)) throw new Error(`Duplicate input for "${name}": ${key}`);
        seen.add(key);
        result.push({ step: [name, value], run, target });
      }
    }
  }
  return result;
}
