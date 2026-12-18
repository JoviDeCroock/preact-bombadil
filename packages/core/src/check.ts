import { type Step } from './actions.js';
import { InvalidStep, Violation, type Scenario } from './scenario.js';

export interface CheckOptions {
  /** Unsigned 32-bit seed. Random by default. */
  seed?: number;
  /** Number of fresh fixtures. Defaults to 25. */
  runs?: number;
  /** Maximum actions per fixture. Defaults to 30. */
  steps?: number;
  /** Bound the cost of minimizing a failure. Defaults to 200 candidate replays. */
  maxShrinks?: number;
}

export class Unconfirmed extends Error {
  readonly name = 'Unconfirmed';
  constructor(property: string, cause?: unknown) {
    super(`Could not reproduce property "${property}" with the recorded steps`, {
      cause
    });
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
  steps: readonly Step[]
): Promise<Violation> {
  try {
    await scenario.replay(steps, { property });
  } catch (error) {
    if (
      error instanceof Violation &&
      error.property === property &&
      error.steps.length === steps.length
    )
      return error;
    throw new Unconfirmed(property, error);
  }
  throw new Unconfirmed(property);
}

/** Delta debugging over semantic actions. A divergent path or a different violation never counts. */
export async function minimize(
  scenario: Scenario,
  property: string,
  steps: readonly Step[],
  maxShrinks = 200
): Promise<Violation> {
  count(maxShrinks, 'maxShrinks', 0);
  let failure = await confirm(scenario, property, steps);
  let granularity = 2;
  let attempts = 0;
  while (failure.steps.length > 1 && attempts < maxShrinks) {
    const current = failure.steps;
    const size = Math.ceil(current.length / granularity);
    let reduced = false;
    for (let i = 0; i < current.length && attempts < maxShrinks; i += size) {
      const candidate = current.slice(0, i).concat(current.slice(i + size));
      attempts++;
      try {
        await scenario.replay(candidate);
      } catch (error) {
        if (error instanceof InvalidStep) continue;
        if (!(error instanceof Violation)) throw error;
        if (error.property !== property) continue;
        failure = error;
        granularity = Math.max(2, granularity - 1);
        reduced = true;
        break;
      }
    }
    if (reduced) continue;
    if (size === 1) break;
    granularity = Math.min(current.length, granularity * 2);
  }
  return confirm(scenario, property, failure.steps);
}

/** Fast, deterministic exploration for models and ordinary test environments. */
export async function check(scenario: Scenario, options: CheckOptions = {}) {
  const runs = count(options.runs ?? 25, 'runs');
  const steps = count(options.steps ?? 30, 'steps');
  const seed = count(options.seed ?? Math.floor(Math.random() * 2 ** 32), 'seed', 0);
  if (seed >= 2 ** 32) throw new RangeError('seed must be an unsigned 32-bit integer');
  const maxShrinks = count(options.maxShrinks ?? 200, 'maxShrinks', 0);
  let state = seed;
  let actions = 0;
  for (let run = 0; run < runs; run++) {
    try {
      const session = await scenario.open();
      try {
        for (let i = 0; i < steps; i++) {
          const choices = session.offers();
          if (!choices.length) break;
          // Numerical Recipes LCG. Use high bits for small action domains.
          state = (Math.imul(1664525, state) + 1013904223) >>> 0;
          const index = Math.floor((state / 2 ** 32) * choices.length);
          await session.step(choices[index]!.step);
          actions++;
        }
      } finally {
        await session.dispose();
      }
    } catch (error) {
      if (!(error instanceof Violation)) throw error;
      const failure = await minimize(scenario, error.property, error.steps, maxShrinks);
      failure.message += `\nSeed ${seed}, run ${run + 1}, reduced ${error.steps.length} actions to ${failure.steps.length}`;
      throw failure;
    }
  }
  return { seed, runs, actions };
}
