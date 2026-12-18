import { afterMicrotasks } from './settle.js';

/** Fixture-local timer dependency for components and stores. Never patches host time. */
export function clock() {
  let now = 0;
  let nextId = 1;
  let advancing = false;
  const timers = new Map<number, { at: number; run: () => void }>();
  function deadline(ms: number) {
    if (!Number.isSafeInteger(ms) || ms < 0 || !Number.isSafeInteger(now + ms))
      throw new RangeError('Expected a nonnegative safe integer delay in milliseconds');
    return now + ms;
  }
  return {
    get now() {
      return now;
    },
    get pending() {
      return timers.size;
    },
    setTimeout(run: () => void, delay = 0) {
      const id = nextId++;
      timers.set(id, { at: deadline(delay), run });
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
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
          timer.run();
          await afterMicrotasks();
        }
        now = end;
      } finally {
        advancing = false;
      }
    }
  };
}
