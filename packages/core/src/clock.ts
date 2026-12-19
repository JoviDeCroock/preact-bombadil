import type { Scope } from './scenario.js';
import { afterMicrotasks } from './settle.js';

export interface ClockOptions {
  /** Replace the host timers and Date until the fixture is disposed. */
  install?: boolean;
  /** Initial time in milliseconds since the Unix epoch. Defaults to zero. */
  now?: number;
}

const installed = Symbol.for('preact-bombadil.clock');
export function hasInstalledClock() {
  return Object.hasOwn(globalThis.setTimeout, installed);
}

type Timer = { at: number; run: () => void; interval?: number };

/** Use as a dependency, or pass clock(scope, { install: true }) during setup. */
export function clock(scope?: Scope, options: ClockOptions = {}) {
  let now = options.now ?? 0;
  if (!Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime()))
    throw new RangeError('Expected a valid initial clock time in milliseconds');
  let nextId = 1;
  let advancing = false;
  let disposed = false;
  const timers = new Map<number, Timer>();
  function deadline(ms: number) {
    if (disposed) throw new Error('This clock has been disposed');
    if (!Number.isSafeInteger(ms) || ms < 0 || !Number.isSafeInteger(now + ms))
      throw new RangeError('Expected a nonnegative safe integer delay in milliseconds');
    return now + ms;
  }
  function queue(run: () => void, delay: number, repeat: boolean) {
    const id = nextId++;
    const at = deadline(delay);
    timers.set(id, { at, run, interval: repeat ? Math.max(1, delay) : undefined });
    return id;
  }
  function clear(id: number) {
    timers.delete(id);
  }
  const time = {
    get now() {
      return now;
    },
    get pending() {
      return timers.size;
    },
    setTimeout(run: () => void, delay = 0) {
      return queue(run, delay, false);
    },
    clearTimeout: clear,
    setInterval(run: () => void, delay = 0) {
      return queue(run, delay, true);
    },
    clearInterval: clear,
    async advance(ms: number) {
      if (advancing) throw new Error('Wait for the previous clock advance to finish');
      const end = deadline(ms);
      advancing = true;
      try {
        let fired = 0;
        for (;;) {
          let next: number | undefined;
          let at = end;
          for (const [id, timer] of timers) {
            if (timer.at < at || (timer.at === at && next === undefined)) {
              at = timer.at;
              next = id;
            }
          }
          if (next === undefined) break;
          if (++fired > 10000)
            throw new Error('Too many timer callbacks in one clock advance');
          const timer = timers.get(next)!;
          timers.delete(next);
          now = at;
          // Reinsert before invocation so clearInterval works inside the callback.
          if (timer.interval !== undefined) {
            timer.at = deadline(timer.interval);
            timers.set(next, timer);
          }
          timer.run();
          await afterMicrotasks();
        }
        now = end;
      } finally {
        advancing = false;
      }
    }
  };

  if (options.install) {
    if (!scope) throw new Error('Installing a clock requires a fixture scope');
    if (hasInstalledClock() || 'clock' in globalThis.setTimeout)
      throw new Error(
        'Another clock owns the global timers. Use an injected clock instead.'
      );
    // Keep Date.parse, Date.UTC, explicit constructors and instanceof intact.
    const hostDate = globalThis.Date;
    const read = () => now;
    const date = new Proxy(hostDate, {
      apply: () => new hostDate(now).toString(),
      construct: (target, args, ctor) =>
        Reflect.construct(target, args.length ? args : [now], ctor),
      get: (target, key, receiver) =>
        key === 'now' ? read : Reflect.get(target, key, receiver)
    });
    function schedule(repeat: boolean) {
      return (callback: unknown, delay = 0, ...args: unknown[]) => {
        if (typeof callback !== 'function')
          throw new TypeError('Expected a timer callback');
        const ms = Math.trunc(Number(delay));
        return queue(
          () => Reflect.apply(callback, globalThis, args),
          ms > 0 && ms <= 2147483647 ? ms : 0,
          repeat
        );
      };
    }
    const replacements = {
      setTimeout: Object.defineProperty(schedule(false), installed, { value: true }),
      clearTimeout: clear,
      setInterval: schedule(true),
      clearInterval: clear,
      Date: date
    };
    const restore: Array<() => void> = [];
    function dispose() {
      disposed = true;
      timers.clear();
      while (restore.length) restore.pop()!();
    }
    try {
      for (const [key, value] of Object.entries(replacements)) {
        const previous = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, {
          configurable: true,
          enumerable: previous?.enumerable,
          writable: true,
          value
        });
        restore.push(() => {
          if (Reflect.get(globalThis, key) !== value) return;
          if (previous) Object.defineProperty(globalThis, key, previous);
          else Reflect.deleteProperty(globalThis, key);
        });
      }
      scope.onCleanup(dispose);
    } catch (error) {
      dispose();
      throw error;
    }
  }
  return time;
}
