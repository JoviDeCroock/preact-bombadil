import {
  check,
  EnvironmentError,
  ScenarioError,
  type Step,
  type PropertyCoverage,
  catalog,
  type CatalogOptions,
  confirm,
  minimize,
  Unconfirmed,
  Violation,
  type CheckOptions,
  type Scenario
} from '@preact-bombadil/core';
import type { Report } from './protocol.js';

type Failure = NonNullable<Report['failure']>;
interface Evidence {
  coverage?: PropertyCoverage;
  hits?: Record<string, number>;
  seed?: number;
  run?: number;
  original?: Failure;
}

function describe({ property, steps, message, kind }: Violation): Failure {
  return { property, steps, message, kind };
}

function evidence({ seed, run, original, coverage }: Violation | Unconfirmed): Evidence {
  return { seed, run, coverage, original: original && describe(original) };
}

export type Task =
  | { kind: 'catalog'; options: CatalogOptions; maxShrinks?: number }
  | { kind: 'verify'; failure: Failure; maxShrinks?: number }
  | { kind: 'replay'; failure: Failure }
  | { kind: 'check'; options: CheckOptions };
export type Verdict =
  | { status: 'environment'; reason: string; steps: readonly Step[] }
  | ({ status: 'catalog' } & Awaited<ReturnType<typeof catalog>>)
  | ({ status: 'passed' } & Awaited<ReturnType<typeof check>>)
  | ({ status: 'failed'; failure: Failure } & Evidence)
  | ({ status: 'unconfirmed'; reason: string } & Evidence);

/** This runs in the project's Vitest environment with the real scenario module. */
export async function evaluate(scenario: Scenario, task: Task): Promise<Verdict> {
  if (scenario.environment === 'jsdom' && typeof document === 'undefined') {
    throw new Error(
      'This component needs a DOM. Use check --dom or explore. For catalog use --dom.'
    );
  }
  try {
    let failure: Violation;
    if (task.kind === 'catalog') {
      try {
        return { status: 'catalog', ...(await catalog(scenario, task.options)) };
      } catch (error) {
        if (!(error instanceof Violation)) throw error;
        try {
          failure = await minimize(
            scenario,
            error.property,
            error.steps,
            task.maxShrinks,
            error.kind
          );
        } catch (replay) {
          if (replay instanceof Unconfirmed)
            Object.assign(replay, { original: error, coverage: error.coverage });
          throw replay;
        }
        Object.assign(failure, { original: error, coverage: error.coverage });
      }
    } else if (task.kind === 'check') {
      try {
        return { status: 'passed', ...(await check(scenario, task.options)) };
      } catch (error) {
        if (!(error instanceof Violation)) throw error;
        failure = error;
      }
    } else if (task.kind === 'replay') {
      // Exactly one attempt in a new Vitest process, with the emitted module path.
      const { property, steps, kind } = task.failure;
      failure = await confirm(scenario, property, steps, kind);
    } else {
      const { property, steps } = task.failure;
      failure = await minimize(
        scenario,
        property,
        steps,
        task.maxShrinks,
        task.failure.kind
      );
    }
    return {
      status: 'failed',
      hits: failure.hits,
      failure: describe(failure),
      ...evidence(failure)
    };
  } catch (error) {
    const cause = error instanceof Unconfirmed ? error.cause : error;
    if (cause instanceof ScenarioError && cause.cause instanceof EnvironmentError) {
      return { status: 'environment', reason: cause.cause.message, steps: cause.steps };
    }
    if (!(error instanceof Unconfirmed)) throw error;
    return {
      status: 'unconfirmed',
      ...evidence(error),
      reason: error.message + (error.cause ? '\n' + String(error.cause) : '')
    };
  }
}
