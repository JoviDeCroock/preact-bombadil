import {
  available,
  copyStep,
  type Action,
  type Offer,
  type Awaitable,
  type Step
} from './actions.js';

export interface Scope {
  /** Runs in reverse registration order even if setup or a property fails. */
  onCleanup(dispose: () => Awaitable<unknown>): void;
}

export type Property<T> = (context: T) => Awaitable<boolean | string>;

export interface Rules<T> {
  actions: (context: T) => Record<string, Action>;
  /** Return true to pass, false or a diagnostic string to fail. */
  properties: Record<string, Property<T>>;
  /** Wait for application work before observing the initial state and each transition. */
  settle?: (context: T) => Awaitable<unknown>;
}

export interface Definition<T> extends Rules<T> {
  setup: (scope: Scope) => Awaitable<T>;
  environment?: 'node' | 'jsdom';
  /** Adapter boundary for frameworks that batch effects during interactions. */
  perform?: (run: () => Promise<void>) => Promise<void>;
}

export class Violation extends Error {
  readonly name = 'Violation';
  constructor(
    readonly property: string,
    readonly steps: readonly Step[],
    detail?: string
  ) {
    super(
      `Property ${JSON.stringify(property)} failed ${steps.length ? 'after ' + JSON.stringify(steps) : 'at setup'}${detail ? '\n' + detail : ''}`
    );
  }
}

export class InvalidStep extends Error {
  readonly name = 'InvalidStep';
  constructor(
    readonly step: Step,
    position: number
  ) {
    super(`Action ${JSON.stringify(step)} is unavailable at step ${position}`);
  }
}

export interface Session {
  offers(): Offer[];
  step(step: Step, native?: { target: unknown; complete: Promise<void> }): Promise<void>;
  dispose(): Promise<void>;
}

export interface Scenario {
  readonly environment: 'node' | 'jsdom';
  readonly properties: readonly string[];
  open(): Promise<Session>;
  replay(steps: readonly Step[], options?: { property?: string }): Promise<void>;
}

export function defineScenario<T>(definition: Definition<T>): Scenario {
  const { setup, actions, settle, perform = run => run() } = definition;
  const checks = Object.entries(definition.properties);
  if (!checks.length) throw new Error('Provide at least one property');
  const properties = checks.map(([name]) => name);

  async function open(): Promise<Session> {
    const cleanup: Array<() => Awaitable<unknown>> = [];
    let closed = false;
    let busy = false;
    async function dispose() {
      if (closed) return;
      closed = true;
      const errors = [];
      while (cleanup.length) {
        try {
          await cleanup.pop()!();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Scenario cleanup failed');
    }

    try {
      const context = await setup({
        onCleanup(fn) {
          if (closed) throw new Error('Scenario already disposed');
          cleanup.push(fn);
        }
      });
      const steps: Step[] = [];
      async function verify() {
        await settle?.(context);
        for (const [name, check] of checks) {
          const result = await check(context);
          if (result === true) continue;
          if (result === false || typeof result === 'string') {
            throw new Violation(name, steps.slice(), result || undefined);
          }
          throw new TypeError(
            `Property "${name}" must return a boolean or diagnostic string`
          );
        }
      }
      await verify();

      function choices() {
        if (closed) throw new Error('Scenario already disposed');
        if (busy) throw new Error('Wait for the previous action to complete');
        return available(actions(context));
      }

      return {
        offers: () => choices().map(({ step, target }) => ({ step, target })),
        async step(input, native) {
          const step = copyStep(input);
          const encoded = JSON.stringify(step);
          const choice = choices().find(
            candidate => JSON.stringify(candidate.step) === encoded
          );
          if (
            !choice ||
            (native && (!choice.target || native.target !== choice.target))
          ) {
            throw new InvalidStep(step, steps.length + 1);
          }
          busy = true;
          steps.push(step);
          try {
            await perform(async () => {
              if (native) await native.complete;
              else await choice.run();
            });
            await verify();
          } finally {
            busy = false;
          }
        },
        dispose
      };
    } catch (error) {
      await dispose();
      throw error;
    }
  }

  return {
    environment: definition.environment ?? 'node',
    properties,
    open,
    async replay(steps, options = {}) {
      if (options.property !== undefined && !properties.includes(options.property)) {
        throw new Error(`Missing regression property "${options.property}"`);
      }
      const session = await open();
      try {
        for (const step of steps) await session.step(step);
      } finally {
        await session.dispose();
      }
    }
  };
}
