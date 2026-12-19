import { expect, it, vi } from 'vitest';
import { choose, defineScenario, InvalidStep, Violation } from '@preact-bombadil/core';

function counter() {
  return defineScenario({
    setup: () => ({ count: 0 }),
    actions: ctx => ({
      reset:
        ctx.count !== 0 &&
        (() => {
          ctx.count = 0;
        }),
      add: choose([1, 2], n => {
        ctx.count += n;
      }),
      double: () => {
        ctx.count *= 2;
      }
    }),
    properties: {
      bounded: ctx => ctx.count <= 3 || `Received ${ctx.count}`
    }
  });
}

it('checks every intermediate state from a fresh setup', async () => {
  const scenario = counter();
  await expect(scenario.replay([['add', 2], 'double', 'reset'])).rejects.toMatchObject({
    name: 'Violation',
    property: 'bounded',
    steps: [['add', 2], 'double'],
    message: expect.stringContaining('Received 4')
  });
  await scenario.replay([['add', 1], 'double']);
  await expect(scenario.replay([], { property: 'deleted' })).rejects.toThrow(
    'Missing regression property'
  );
});

it('checks guards and concrete choices during replay', async () => {
  const session = await counter().open();
  expect(session.offers().map(x => x.step)).toEqual([['add', 1], ['add', 2], 'double']);
  await expect(session.step('reset')).rejects.toThrow(InvalidStep);
  await expect(session.step(['add', 5])).rejects.toThrow(InvalidStep);
  await expect(session.step('constructor')).rejects.toThrow(InvalidStep);
  await session.step(['add', 2]);
  expect(session.offers().map(x => x.step)).toContain('reset');
  await session.dispose();
  await expect(session.step('double')).rejects.toThrow('already disposed');
});

it('settles async work before checking and cleans up in reverse order exactly once', async () => {
  const log: string[] = [];
  const scenario = defineScenario({
    setup: ({ onCleanup }) => {
      onCleanup(() => log.push('last'));
      onCleanup(async () => {
        log.push('first');
      });
      return {};
    },
    actions: () => ({
      click: async () => {
        await Promise.resolve();
        log.push('clicked');
      }
    }),
    settle: () => log.push('settled'),
    properties: {
      ready: () => {
        log.push('verified');
        return true;
      }
    }
  });
  const session = await scenario.open();
  const running = session.step('click');
  await expect(session.step('click')).rejects.toThrow('previous action');
  await running;
  await session.dispose();
  await session.dispose();
  expect(log).toEqual([
    'settled',
    'verified',
    'clicked',
    'settled',
    'verified',
    'first',
    'last'
  ]);
});

it('checks initial properties and disposes partial setup on errors', async () => {
  const cleanup = vi.fn();
  const initial = defineScenario({
    setup({ onCleanup }) {
      onCleanup(cleanup);
    },
    actions: () => ({}),
    properties: { ready: () => false }
  });
  await expect(initial.open()).rejects.toThrow(Violation);
  const broken = defineScenario({
    setup({ onCleanup }) {
      onCleanup(cleanup);
      throw Error('setup failed');
    },
    actions: () => ({}),
    properties: { ready: () => true }
  });
  await expect(broken.open()).rejects.toThrow('setup failed');
  expect(cleanup).toHaveBeenCalledTimes(2);
});

it('keeps the original trace even if the application mutates the argument', async () => {
  const args = [{ list: [1, 2] }];
  const scenario = defineScenario({
    setup: () => ({ ok: true }),
    actions: ctx => ({
      take: choose(args, value => {
        value.list.pop();
        ctx.ok = false;
      })
    }),
    properties: { ok: ctx => ctx.ok }
  });
  await expect(scenario.replay([['take', args[0]!]])).rejects.toMatchObject({
    steps: [['take', { list: [1, 2] }]]
  });
  expect(args[0]!.list).toEqual([1, 2]);
});

it('rejects lossy inputs and missing properties', async () => {
  expect(() =>
    defineScenario({ setup: () => null, actions: () => ({}), properties: {} })
  ).toThrow('at least one');
  // @ts-expect-error NaN is outside the domain. Check untyped callers as well.
  await expect(counter().replay([['add', NaN]])).rejects.toThrow('lossless JSON');
});

it('accepts typed inputs by value, regardless of key order', async () => {
  interface Person {
    id: number;
    name: string;
  }
  const people: Person[] = [{ name: 'Ada', id: 10 }];
  const selected = vi.fn();
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({
      select: choose(people, person => selected(person)),
      reset: () => selected.mockClear()
    }),
    properties: { ok: () => true }
  });
  await scenario.replay([['select', { id: 10, name: 'Ada' }]]);
  expect(selected).toHaveBeenCalledWith(people[0]);
  if (false) {
    // @ts-expect-error unknown action names should not compile
    await scenario.replay(['removed']);
    // @ts-expect-error parameterized actions require a concrete input
    await scenario.replay(['select']);
    // @ts-expect-error plain actions take no input
    await scenario.replay([['reset', 1]]);
    // @ts-expect-error missing the name on a typed action input
    await scenario.replay([['select', { id: 1 }]]);
    // @ts-expect-error literal domains are preserved
    await counter().replay([['add', 3]]);
  }
});

it('executes the original choice after a caller mutates its input list', async () => {
  const people = [{ id: 10 }];
  const save = vi.fn();
  const select = choose(people, save);
  people[0]!.id = 11;
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({ select }),
    properties: { ok: () => true }
  });
  await scenario.replay([['select', { id: 10 }]]);
  expect(save).toHaveBeenCalledWith({ id: 10 });
});

it('flags ambiguous inputs instead of silently replaying the first variant', async () => {
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({ x: choose([1, 1], () => {}) }),
    properties: { ok: () => true }
  });
  await expect(scenario.replay([['x', 1]])).rejects.toThrow('Duplicate input');
});

it('waits for the driver after settle on mount and each step, only in that session', async () => {
  const calls: string[] = [];
  const scenario = defineScenario({
    setup: () => ({}),
    actions: () => ({ go: () => calls.push('go') }),
    settle: () => calls.push('settle'),
    properties: {
      ok: () => {
        calls.push('check');
        return true;
      }
    }
  });
  const session = await scenario.open({
    beforeCheck: async () => {
      calls.push('frame');
    }
  });
  try {
    await session.step('go');
  } finally {
    await session.dispose();
  }
  await scenario.replay([]);
  expect(calls).toEqual([
    'settle',
    'frame',
    'check',
    'go',
    'settle',
    'frame',
    'check',
    'settle',
    'check'
  ]);
});

it('reports a stalled driver as a timeout and disposes the fixture', async () => {
  const dispose = vi.fn();
  const scenario = defineScenario({
    actionTimeoutMs: 25,
    setup: ({ onCleanup }) => onCleanup(dispose),
    actions: () => ({}),
    properties: { ok: () => true }
  });
  await expect(
    scenario.open({ beforeCheck: () => new Promise(() => {}) })
  ).rejects.toMatchObject({
    name: 'ScenarioError',
    steps: [],
    message: expect.stringMatching(/Before checking properties.*Timed out/)
  });
  expect(dispose).toHaveBeenCalledOnce();
});
