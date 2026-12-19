import type { Awaitable } from './actions.js';

export const skipped = Symbol('skipped property');
export type Property<T> = (context: T) => Awaitable<boolean | string | typeof skipped>;

export class GuardError extends Error {}

/** Check a property only where its precondition holds. A skip is visible in coverage. */
export function when<T>(guard: (context: T) => boolean, check: Property<T>): Property<T> {
  return context => {
    let enabled;
    try {
      enabled = guard(context);
      if (typeof enabled !== 'boolean')
        throw new TypeError('Expected a boolean condition');
    } catch (error) {
      throw new GuardError(String(error), { cause: error });
    }
    return enabled ? check(context) : skipped;
  };
}

/** Run only when the selected request queue is empty. Never waits for a future action. */
export function whenSettled<T>(
  select: (context: T) => { readonly pending: readonly unknown[] },
  check: Property<T>
): Property<T> {
  return when(context => {
    const { pending } = select(context);
    if (!Array.isArray(pending))
      throw new TypeError('Expected a request queue with a pending array');
    return pending.length === 0;
  }, check);
}

export interface PropertyCounts {
  /** All evaluations, including setup and failing checks. */
  checked: number;
  /** Guard returned false. */
  skipped: number;
  /** Evaluations after an action, excluding setup. */
  afterAction: number;
}
export type PropertyCoverage = Record<string, PropertyCounts>;
export type PropertyObserver = (name: string, checked: boolean, step: number) => void;

/** Collect one campaign's observations. Shrinking and confirmation use separate sessions. */
export function propertyTracker(names: readonly string[]) {
  const coverage: PropertyCoverage = Object.create(null);
  for (const name of names)
    if (name !== 'noActionErrors')
      coverage[name] = { checked: 0, skipped: 0, afterAction: 0 };
  const onProperty: PropertyObserver = (name, checked, step) => {
    const counts = coverage[name]!;
    if (checked) {
      counts.checked++;
      if (step > 0) counts.afterAction++;
    } else counts.skipped++;
  };
  return { coverage, onProperty };
}

export function requireProperties(
  coverage: PropertyCoverage,
  names: readonly string[] = []
) {
  const missing = names.filter(
    name => !Object.hasOwn(coverage, name) || !coverage[name]?.checked
  );
  if (missing.length)
    throw new Error('Required properties were never checked: ' + missing.join(', '));
}
