import {
  skipped,
  GuardError,
  type Property,
  type PropertyObserver
} from './properties.js';
import { trackRequests, pendingHint, type Pending } from './requests.js';
import {
  Violation,
  ScenarioError,
  InvalidStep,
  EnvironmentError,
  disposeAfter
} from './errors.js';
import {
  available,
  copyJson,
  copyStep,
  type ActionMap,
  type StepsFor,
  type Offer,
  type Awaitable,
  type Step,
  type Json
} from './actions.js';

// The watchdog must keep ticking when a fixture installs fake timers.
const schedule = globalThis.setTimeout.bind(globalThis);
const cancel = globalThis.clearTimeout.bind(globalThis);

export interface Scope {
  /** Runs in reverse registration order even if setup or a property fails. */
  onCleanup(dispose: () => Awaitable<unknown>): void;
}

interface SessionOptions {
  beforeCheck?: () => Promise<void>;
  onProperty?: PropertyObserver;
}

export interface Rules<T, A extends ActionMap = ActionMap> {
  /** Deterministic state projection for cataloguing or comparing independent fixtures. */
  observe?: (context: T) => Json;
  /** Maximum wait for an action or settle hook in milliseconds (default 5000). */
  actionTimeoutMs?: number;
  /** Relative positive integer weights by action name. Unlisted actions weigh one. */
  weights?: Readonly<Record<string, number>>;
  actions: (context: T) => A;
  /** Return true to pass, false or a diagnostic string to fail. */
  properties: Record<string, Property<T>>;
  /** Wait for application work before observing the initial state and each transition. */
  settle?: (context: T, step?: Step) => Awaitable<unknown>;
}

export interface Definition<T, A extends ActionMap = ActionMap> extends Rules<T, A> {
  setup: (scope: Scope) => Awaitable<T>;
  environment?: 'node' | 'jsdom';
  /** Adapter boundary for frameworks that batch effects during interactions. */
  perform?: (run: () => Promise<void>) => Promise<void>;
}

export interface Session {
  observe?(): Json;
  offers(): Offer[];
  step(step: Step, native?: { target: unknown; complete: Promise<void> }): Promise<void>;
  dispose(): Promise<void>;
}

export interface Scenario<S extends Step = Step> {
  readonly environment: 'node' | 'jsdom';
  readonly weights?: Readonly<Record<string, number>>;
  readonly properties: readonly string[];
  /** Drivers may wait for host work after the fixture settles, before each property pass. */
  open(options?: SessionOptions): Promise<Session>;
  replay(steps: readonly S[], options?: { property?: string }): Promise<void>;
}

export async function usingSession(
  open: () => Promise<Session>,
  run: (session: Session) => Promise<void>
) {
  const session = await open();
  try {
    await run(session);
  } catch (error) {
    return disposeAfter(error, session.dispose);
  }
  await session.dispose();
}

export function defineScenario<T, A extends ActionMap = ActionMap>(
  definition: Definition<T, A>
): Scenario<StepsFor<A>> {
  const { setup, actions, settle, perform = run => run() } = definition;
  const timeout = definition.actionTimeoutMs ?? 5000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647)
    throw new RangeError('actionTimeoutMs must be a positive 32-bit integer');
  const weights = Object.freeze({ ...definition.weights });
  for (const [name, weight] of Object.entries(weights)) {
    if (!Number.isSafeInteger(weight) || weight < 1 || weight > 2147483647)
      throw new RangeError('Expected a positive integer weight for ' + name);
  }
  const checks = Object.entries(definition.properties);
  if (!checks.length) throw new Error('Provide at least one property');
  const properties = checks.map(([name]) => name);
  const noActionErrors = 'noActionErrors';
  if (properties.includes(noActionErrors))
    throw new Error('The property "noActionErrors" is provided automatically');
  properties.push(noActionErrors);

  async function open(
    { beforeCheck, onProperty }: SessionOptions = {},
    queues = new Set<Pending>()
  ): Promise<Session> {
    const cleanup: Array<() => Awaitable<unknown>> = [];
    let closed = false;
    let busy = false;
    const steps: Step[] = [];
    async function bounded(phase: string, run: () => Awaitable<unknown>) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = trackRequests(queues, run);
        if (!result || typeof (result as PromiseLike<unknown>).then !== 'function')
          return;
        await Promise.race([
          result,
          new Promise<never>((_, reject) => {
            timer = schedule(() => {
              reject(
                new ScenarioError(
                  phase,
                  steps.slice(),
                  new Error(
                    'Timed out after ' +
                      timeout +
                      'ms.' +
                      pendingHint(queues) +
                      ' If another action must respond, start the request without awaiting it or use autoModel background.'
                  )
                )
              );
            }, timeout);
          })
        ]);
      } finally {
        if (timer !== undefined) cancel(timer);
      }
    }
    async function dispose() {
      if (closed) return;
      if (busy) throw new Error('Wait for the previous action before disposing');
      closed = true;
      const errors = [];
      while (cleanup.length) {
        try {
          await cleanup.pop()!();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length)
        throw new ScenarioError(
          'Cleanup',
          steps.slice(),
          new AggregateError(errors, errors.map(String).join(', '))
        );
    }

    try {
      const context = await trackRequests(queues, () =>
        setup({
          onCleanup(fn) {
            if (closed) throw new Error('Scenario already disposed');
            cleanup.push(fn);
          }
        })
      );
      async function verify() {
        try {
          if (settle)
            await perform(() =>
              bounded('Settle', () =>
                settle(context, steps.length ? copyStep(steps.at(-1)!) : undefined)
              )
            );
          // A render flushed at the end of settle can itself schedule host work.
          // Keep the driver's wait inside the adapter's error and timeout guards.
          if (beforeCheck)
            await perform(() => bounded('Before checking properties', beforeCheck));
        } catch (error) {
          if (error instanceof ScenarioError) throw error;
          throw new ScenarioError('Settle', steps.slice(), error);
        }
        for (const [name, check] of checks) {
          let result;
          try {
            result = await trackRequests(queues, () => check(context));
          } catch (error) {
            if (error instanceof GuardError)
              throw new ScenarioError(
                'Condition for ' + JSON.stringify(name),
                steps.slice(),
                error.cause
              );
            onProperty?.(name, true, steps.length);
            const type = error instanceof Error ? error.name : typeof error;
            throw new Violation(name, steps.slice(), String(error), 'throw:' + type, {
              cause: error
            });
          }
          onProperty?.(name, result !== skipped, steps.length);
          if (result === true || result === skipped) continue;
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
        try {
          return trackRequests(queues, () => available(actions(context)));
        } catch (error) {
          throw new ScenarioError('Enumerating actions', steps.slice(), error);
        }
      }

      return {
        observe:
          definition.observe &&
          (() => {
            if (closed || busy) throw new Error('Can only observe an idle, open session');
            try {
              return copyJson(definition.observe!(context));
            } catch (error) {
              throw new ScenarioError('Observing state', steps.slice(), error);
            }
          }),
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
            try {
              const name = typeof step === 'string' ? step : step[0];
              await perform(() =>
                bounded('Action ' + JSON.stringify(name), () =>
                  native ? native.complete : choice.run()
                )
              );
            } catch (error) {
              if (error instanceof EnvironmentError)
                throw new ScenarioError('Environment', steps.slice(), error);
              if (error instanceof ScenarioError) throw error;
              // Keep a render, handler or model exception reproducible. Shrinking
              // must not trade it for another crash in an unrelated action.
              const action = typeof step === 'string' ? step : step[0];
              const detail = String(error);
              throw new Violation(
                noActionErrors,
                steps.slice(),
                detail,
                'crash:' + JSON.stringify([action, detail]),
                { cause: error }
              );
            }
            await verify();
          } finally {
            busy = false;
          }
        },
        dispose
      };
    } catch (error) {
      return disposeAfter(
        error instanceof Violation || error instanceof ScenarioError
          ? error
          : new ScenarioError('Setup', [], error),
        dispose
      );
    }
  }

  return {
    weights,
    environment: definition.environment ?? 'node',
    properties,
    open,
    async replay(steps, options = {}) {
      if (options.property !== undefined && !properties.includes(options.property)) {
        throw new Error(`Missing regression property "${options.property}"`);
      }
      const target = options.property;
      const queues = new Set<Pending>();
      await usingSession(
        () =>
          open(
            {
              onProperty(name, checked, index) {
                if (target === name && index === steps.length && !checked)
                  throw new ScenarioError(
                    'Regression',
                    steps,
                    new Error(
                      'Property ' +
                        JSON.stringify(name) +
                        ' was skipped at the final step.' +
                        pendingHint(queues) +
                        ' Check its condition and the recorded steps.'
                    )
                  );
              }
            },
            queues
          ),
        async session => {
          for (const step of steps) await session.step(step);
        }
      );
    }
  };
}
