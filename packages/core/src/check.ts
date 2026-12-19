import {
  propertyTracker,
  requireProperties,
  type PropertyCoverage
} from './properties.js';
import { type Step } from './actions.js';
import { InvalidStep, Violation } from './errors.js';
import { usingSession, type Scenario } from './scenario.js';

export interface CheckOptions {
  /** Unsigned 32-bit seed. Random by default. */
  seed?: number;
  /** Number of fresh fixtures. Defaults to 25. */
  runs?: number;
  /** Maximum actions per fixture. Defaults to 30. */
  steps?: number;
  /** Bound the cost of minimizing a failure. Defaults to 200 candidate replays. */
  maxShrinks?: number;
  /** Fail if one of these actions was not exercised over the entire campaign. */
  requireActions?: readonly string[];
  requireProperties?: readonly string[];
}

export class Unconfirmed extends Error {
  readonly name = 'Unconfirmed';
  declare readonly coverage?: PropertyCoverage;
  declare readonly run?: number;
  declare readonly seed?: number;
  declare readonly original?: Violation;
  constructor(
    readonly property: string,
    readonly steps: readonly Step[],
    cause?: unknown
  ) {
    super(
      `Could not reproduce property "${property}" with ${JSON.stringify(steps)}. Check for shared state or nondeterministic actions.`,
      { cause }
    );
  }
}

function count(value: number, name: string, min = 1) {
  if (!Number.isSafeInteger(value) || value < min)
    throw new RangeError(`${name} must be an integer >= ${min}`);
  return value;
}

/** Require a fresh replay to fail for the same reason at the end of the trace. */
export async function confirm(
  scenario: Scenario,
  property: string,
  steps: readonly Step[],
  kind?: string
): Promise<Violation> {
  try {
    await scenario.replay(steps, { property });
  } catch (error) {
    if (
      error instanceof Violation &&
      error.property === property &&
      error.steps.length === steps.length &&
      (kind === undefined || error.kind === kind)
    )
      return error;
    throw new Unconfirmed(property, steps, error);
  }
  throw new Unconfirmed(property, steps);
}

/** Delta debugging over semantic actions. A divergent path or a different violation never counts. */
export async function minimize(
  scenario: Scenario,
  property: string,
  steps: readonly Step[],
  maxShrinks = 200,
  kind?: string
): Promise<Violation> {
  count(maxShrinks, 'maxShrinks', 0);
  const initial = await confirm(scenario, property, steps, kind);
  const failure = await reduceTrace(initial, maxShrinks, async candidate => {
    try {
      await usingSession(
        () => scenario.open(),
        async session => {
          for (const step of candidate) {
            try {
              await session.step(step);
            } catch (error) {
              // Deleting a send can disable a later response. Only the shrink
              // search may omit it. The resulting trace must still replay strictly.
              if (!(error instanceof InvalidStep)) throw error;
            }
          }
        }
      );
    } catch (error) {
      if (error instanceof Violation) return error;
    }
  });
  return confirm(scenario, property, failure.steps, failure.kind);
}

/** Shared reduction budget and failure identity for in-process and browser replays. */
export async function reduceTrace<
  F extends Pick<Violation, 'property' | 'kind' | 'steps'>
>(initial: F, maxShrinks: number, probe: (steps: Step[]) => Promise<F | undefined>) {
  let failure = initial;
  let granularity = 2;
  let attempts = 0;
  while (failure.steps.length > 1 && attempts < maxShrinks) {
    const current = failure.steps;
    const size = Math.ceil(current.length / granularity);
    let reduced = false;
    for (let i = 0; i < current.length && attempts < maxShrinks; i += size) {
      const candidate = current.slice(0, i).concat(current.slice(i + size));
      attempts++;
      const found = await probe(candidate);
      if (
        found &&
        found.property === initial.property &&
        found.kind === initial.kind &&
        found.steps.length < current.length
      ) {
        failure = found;
        granularity = Math.max(2, granularity - 1);
        reduced = true;
        break;
      }
    }
    if (reduced) continue;
    if (size === 1) break;
    granularity = Math.min(current.length, granularity * 2);
  }
  return failure;
}

function annotate(error: unknown, seed: number, run: number): never {
  if (error instanceof Error) {
    Object.assign(error, { seed, run });
    error.message += `\nSeed ${seed}, run ${run}`;
  }
  throw error;
}

/** Fast, deterministic exploration for models and ordinary test environments. */
export async function check(scenario: Scenario, options: CheckOptions = {}) {
  const runs = count(options.runs ?? 25, 'runs');
  const steps = count(options.steps ?? 30, 'steps');
  const seed = count(options.seed ?? Math.floor(Math.random() * 2 ** 32), 'seed', 0);
  if (seed >= 2 ** 32) throw new RangeError('seed must be an unsigned 32-bit integer');
  const maxShrinks = count(options.maxShrinks ?? 200, 'maxShrinks', 0);
  const { coverage, onProperty } = propertyTracker(scenario.properties);
  const hits = new Map<string, number>();
  let state = seed;
  let actions = 0;
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  const weights = new Map(Object.entries(scenario.weights ?? {}));
  function pickGroup(groups: Map<string, Step[]>) {
    let total = 0;
    for (const name of groups.keys()) total += weights.get(name) ?? 1;
    let index = random() * total;
    for (const entry of groups) {
      index -= weights.get(entry[0]) ?? 1;
      if (index < 0) return entry;
    }
    throw new Error('No action available');
  }
  for (let run = 1; run <= runs; run++) {
    try {
      await usingSession(
        () => scenario.open({ onProperty }),
        async session => {
          for (let i = 0; i < steps; i++) {
            // First choose a name so a large input domain cannot starve the other actions.
            const groups = new Map<string, Step[]>();
            for (const { step } of session.offers()) {
              const name = typeof step === 'string' ? step : step[0];
              if (!groups.has(name)) groups.set(name, []);
              groups.get(name)!.push(step);
            }
            if (!groups.size) break;
            const [name, variants] = pickGroup(groups);
            hits.set(name, (hits.get(name) ?? 0) + 1);
            await session.step(
              variants.length === 1
                ? variants[0]!
                : variants[Math.floor(random() * variants.length)]!
            );
            actions++;
          }
        }
      );
    } catch (error) {
      if (!(error instanceof Violation)) annotate(error, seed, run);
      let failure;
      try {
        failure = await minimize(
          scenario,
          error.property,
          error.steps,
          maxShrinks,
          error.kind
        );
      } catch (divergence) {
        if (divergence instanceof Unconfirmed)
          Object.assign(divergence, { original: error, coverage });
        annotate(divergence, seed, run);
      }
      Object.assign(failure, {
        original: error,
        coverage,
        hits: Object.fromEntries(hits)
      });
      if (failure.steps.length < error.steps.length)
        failure.message += `\nReduced ${error.steps.length} actions to ${failure.steps.length}`;
      annotate(failure, seed, run);
    }
  }
  if (!actions)
    throw new Error(`No actions ran with seed ${seed}. Check guards and query targets.`);
  const missed = options.requireActions?.filter(action => !hits.has(action));
  if (missed?.length)
    throw new Error(`Seed ${seed} did not exercise: ${missed.join(', ')}`);
  requireProperties(coverage, options.requireProperties);
  return { seed, runs, actions, coverage, hits: Object.fromEntries(hits) };
}
