import { expect, it } from 'vitest';
import { clock, defineScenario } from '@preact-bombadil/core';

it('fires in deadline and insertion order, draining promise work between callbacks', async () => {
  const time = clock();
  const log: string[] = [];
  const cancel = time.setTimeout(() => log.push('cancelled'), 5000);
  time.setTimeout(() => log.push('last'), 5000);
  time.setTimeout(() => {
    log.push('toast ' + time.now);
    void Promise.resolve().then(() => {
      time.clearTimeout(cancel);
      time.setTimeout(() => log.push('nested'), 1000);
    });
  }, 4000);
  await time.advance(3999);
  expect(log).toEqual([]);
  await time.advance(1001);
  expect(log).toEqual(['toast 4000', 'last', 'nested']);
  expect(time.pending).toBe(0);
  expect(time.now).toBe(5000);
});

it('keeps clocks independent and propagates callback errors to the step', async () => {
  const a = clock(),
    b = clock();
  a.setTimeout(() => {
    throw Error('expired');
  }, 3);
  await expect(a.advance(4)).rejects.toThrow('expired');
  expect(a.now).toBe(3);
  await a.advance(1);
  expect(a.now).toBe(4);
  expect(b.now).toBe(0);
  await expect(a.advance(-1)).rejects.toThrow('nonnegative');
});

it('controls wall time, interval polling and callback arguments until cleanup', async () => {
  const originals = { Date, setTimeout, clearTimeout, setInterval, clearInterval };
  const scenario = defineScenario({
    setup(scope) {
      const time = clock(scope, { install: true, now: 1000 });
      const events: string[] = [];
      const id = setInterval(
        (event: string) => {
          events.push(event + Date.now());
          if (events.length === 2) clearInterval(id);
        },
        200,
        'poll'
      );
      setTimeout(() => events.push(new Date().toISOString()), 500);
      const cancelled = setTimeout(() => events.push('cancelled'), 100);
      clearTimeout(cancelled);
      return { time, events };
    },
    actions: ({ time }) => ({ tick: () => time.advance(500) }),
    properties: {
      date: ({ time }) =>
        Date.now() === time.now &&
        Number(new Date()) === time.now &&
        new Date(37).getTime() === 37 &&
        new Date() instanceof Date &&
        Date() === new Date(time.now).toString() &&
        Date.UTC(1970, 0) === 0,
      polled: ({ time, events }) =>
        time.now === 1000 ||
        (events.join(',') === 'poll1200,poll1400,1970-01-01T00:00:01.500Z' &&
          time.pending === 0)
    }
  });
  await scenario.replay(['tick']);
  await scenario.replay(['tick']);
  for (const [key, fn] of Object.entries(originals))
    expect(Reflect.get(globalThis, key)).toBe(fn);
});

it('restores timers after setup errors and keeps a blocked action watchdog on host time', async () => {
  const original = setTimeout;
  const double = defineScenario({
    setup(scope) {
      clock(scope, { install: true });
      return clock(scope, { install: true });
    },
    actions: () => ({}),
    properties: { valid: () => true }
  });
  await expect(double.open()).rejects.toThrow('Another clock');
  expect(setTimeout).toBe(original);
  const blocked = defineScenario({
    actionTimeoutMs: 25,
    setup: scope => clock(scope, { install: true }),
    actions: () => ({ wait: () => new Promise(resolve => setTimeout(resolve, 1)) }),
    properties: { valid: () => true }
  });
  await expect(blocked.replay(['wait'])).rejects.toThrow('Timed out after 25ms');
  expect(setTimeout).toBe(original);
});

it('rejects overlapping installations without disturbing the current owner', async () => {
  const original = Date;
  const scenario = defineScenario({
    setup: scope => clock(scope, { install: true }),
    actions: () => ({}),
    properties: { valid: () => true }
  });
  const session = await scenario.open();
  try {
    await expect(scenario.open()).rejects.toThrow('Another clock');
    expect(Date.now()).toBe(0);
  } finally {
    await session.dispose();
  }
  expect(Date).toBe(original);
});
