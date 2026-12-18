import {
  check,
  confirm,
  minimize,
  Unconfirmed,
  Violation,
  type CheckOptions,
  type Scenario
} from '@preact-bombadil/core';
import type { Report } from './protocol.js';

type Failure = NonNullable<Report['failure']>;
export type Task =
  | { kind: 'verify' | 'replay'; failure: Failure }
  | { kind: 'check'; options: CheckOptions };
export type Verdict =
  | { status: 'passed'; seed: number; actions: number; runs: number }
  | { status: 'failed'; failure: Failure }
  | { status: 'unconfirmed'; reason: string };

/** This runs in the project's Vitest environment with the real scenario module. */
export async function evaluate(scenario: Scenario, task: Task): Promise<Verdict> {
  if (scenario.environment === 'jsdom' && typeof document === 'undefined') {
    throw new Error('This component needs a DOM. Use check --dom or explore.');
  }
  try {
    let failure: Violation;
    if (task.kind === 'check') {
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
      failure = await minimize(scenario, property, steps, undefined, task.failure.kind);
    }
    const { property, steps, message, kind } = failure;
    return { status: 'failed', failure: { property, steps, message, kind } };
  } catch (error) {
    if (!(error instanceof Unconfirmed)) throw error;
    return {
      status: 'unconfirmed',
      reason: error.message + (error.cause ? '\n' + String(error.cause) : '')
    };
  }
}
