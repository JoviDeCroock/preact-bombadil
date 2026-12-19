import type { PropertyCoverage } from './properties.js';
import type { Step } from './actions.js';

function location(steps: readonly Step[]) {
  if (steps.length > 3)
    return (
      'at step ' +
      steps.length +
      '\n' +
      steps.map((step, i) => '  ' + (i + 1) + '. ' + JSON.stringify(step)).join('\n')
    );
  return steps.length ? 'after ' + JSON.stringify(steps) : 'at setup';
}

export class Violation extends Error {
  readonly name = 'Violation';
  declare readonly run?: number;
  declare readonly coverage?: PropertyCoverage;
  declare readonly hits?: Record<string, number>;
  declare readonly seed?: number;
  /** The unreduced observation from a seeded check, before any replay. */
  declare readonly original?: Violation;
  declare readonly cleanupError?: Error;
  constructor(
    readonly property: string,
    readonly steps: readonly Step[],
    detail?: string,
    readonly kind = 'predicate',
    options?: ErrorOptions
  ) {
    super(
      `Property ${JSON.stringify(property)} failed ${location(steps)}${detail ? '\n' + detail : ''}`,
      options
    );
  }
}

/** A missing capability of the test host, not a component counterexample. */
export class EnvironmentError extends Error {
  readonly name = 'EnvironmentError';
}

/** A broken fixture must not be mistaken for an invariant counterexample. */
export class ScenarioError extends Error {
  readonly name = 'ScenarioError';
  constructor(
    readonly phase: string,
    readonly steps: readonly Step[],
    cause: unknown
  ) {
    super(`${phase} failed ${location(steps)}: ${String(cause)}`, { cause });
  }
}

export class InvalidStep extends Error {
  readonly name = 'InvalidStep';
  constructor(
    readonly step: Step,
    position: number
  ) {
    super(
      `Action ${JSON.stringify(step)} is unavailable at step ${position}. If the fix removed or disabled a control, update the regression to check that behavior.`
    );
  }
}

/** Preserve the primary error and trace even if one of several cleanup handlers also failed. */
export async function disposeAfter(
  error: unknown,
  dispose: () => Promise<void>
): Promise<never> {
  try {
    await dispose();
  } catch (cleanup) {
    if (!(error instanceof Error))
      throw new AggregateError([error, cleanup], 'Run and cleanup failed');
    Object.assign(error, { cleanupError: cleanup });
    error.message += '\nCleanup also failed: ' + String(cleanup);
  }
  throw error;
}
