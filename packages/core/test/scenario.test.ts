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
  await expect(counter().replay([['add', NaN]])).rejects.toThrow('lossless JSON');
});
