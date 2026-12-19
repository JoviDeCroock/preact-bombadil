import { expect, it, vi } from 'vitest';
import {
  check,
  catalog,
  defineScenario,
  when,
  whenSettled,
  requests,
  fakeFetch
} from '@preact-bombadil/core';

function machine() {
  return defineScenario({
    setup: () => ({ ready: false }),
    observe: m => m.ready,
    actions: m => ({
      enable:
        !m.ready &&
        (() => {
          m.ready = true;
        })
    }),
    properties: {
      readyOnly: when(
        m => m.ready,
        async m => m.ready
      ),
      before: when(
        m => !m.ready,
        m => !m.ready
      ),
      unreachable: when(
        () => false,
        () => false
      ),
      always: () => true
    }
  });
}

it('counts skipped properties independently of checks and rejects missing coverage on demand', async () => {
  const scenario = machine();
  const result = await check(scenario, {
    seed: 12,
    runs: 2,
    requireProperties: ['readyOnly']
  });
  expect(result.coverage).toEqual({
    readyOnly: { checked: 2, skipped: 2, afterAction: 2 },
    before: { checked: 2, skipped: 2, afterAction: 0 },
    unreachable: { checked: 0, skipped: 4, afterAction: 0 },
    always: { checked: 4, skipped: 0, afterAction: 2 }
  });
  await expect(
    check(scenario, { runs: 1, requireProperties: ['unreachable', 'typo'] })
  ).rejects.toThrow('unreachable, typo');
  await expect(catalog(scenario, { requireProperties: ['unreachable'] })).rejects.toThrow(
    'unreachable'
  );
});

it('counts the initial observation and edges without counting catalog prefix replays', async () => {
  const scenario = defineScenario({
    setup: () => ({ n: 0 }),
    observe: m => m.n,
    actions: m => ({ next: m.n < 3 && (() => m.n++) }),
    properties: {
      last: when(
        m => m.n === 3,
        () => true
      )
    }
  });
  expect((await catalog(scenario)).coverage.last).toEqual({
    checked: 1,
    skipped: 3,
    afterAction: 1
  });
});

it('requires the named property at the end of a regression even if it passed earlier', async () => {
  const scenario = machine();
  await scenario.replay(['enable'], { property: 'readyOnly' });
  await expect(scenario.replay(['enable'], { property: 'before' })).rejects.toThrow(
    'skipped at the final step'
  );
  await expect(scenario.replay([], { property: 'readyOnly' })).rejects.toThrow(
    'skipped at the final step'
  );
});

it('gates on the selected queue and keeps coverage of the original failure through shrinking', async () => {
  const checkDone = vi.fn(() => 'stale');
  const scenario = defineScenario({
    setup: () => {
      const api = requests<string, string>();
      void api.send('first');
      void api.send('second');
      return { api };
    },
    actions: ({ api }) => ({ reply: () => api.resolve(api.pending[0]!.id, 'ok') }),
    properties: { done: whenSettled(m => m.api, checkDone) }
  });
  await expect(check(scenario, { seed: 1 })).rejects.toMatchObject({
    property: 'done',
    steps: ['reply', 'reply'],
    coverage: { done: { checked: 1, skipped: 2, afterAction: 1 } }
  });
  expect(checkDone).toHaveBeenCalled();
});

it('counts exceptions as evaluations but treats broken conditions as fixture errors', async () => {
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({}),
    properties: {
      fails: when(
        () => true,
        () => {
          throw new Error('bad');
        }
      )
    }
  });
  await expect(check(scenario)).rejects.toMatchObject({
    kind: 'throw:Error',
    coverage: { fails: { checked: 1, skipped: 0 } }
  });
  const broken = defineScenario({
    setup: () => null,
    actions: () => ({}),
    properties: {
      fails: when(
        () => {
          throw Error('missing fixture');
        },
        () => true
      )
    }
  });
  await expect(broken.open()).rejects.toMatchObject({
    name: 'ScenarioError',
    phase: 'Condition for "fails"'
  });
});

it('reports pending lanes and IDs for follow-up requests without exposing inputs', async () => {
  const scenario = defineScenario({
    async setup(scope) {
      await Promise.resolve();
      const net = fakeFetch(scope, { install: false });
      const jobs = requests<string, void>({ lane: () => 'background' });
      void jobs.send('private payload');
      void net.fetch('/list').then(() => net.fetch('/probe?secret=hidden'));
      return { net, jobs };
    },
    actions: m => ({ reply: m.net.respond(() => Response.json([])) }),
    properties: {
      loaded: whenSettled(
        m => m.net,
        () => true
      ),
      idle: whenSettled(
        m => m.jobs,
        () => true
      )
    }
  });
  const result = scenario.replay([['reply', 'GET /list']], { property: 'loaded' });
  await expect(result).rejects.toMatchObject({
    phase: 'Regression',
    message: expect.stringContaining(
      'Pending requests: #2 ("GET /probe"), #1 ("background").'
    )
  });
  await expect(result).rejects.not.toThrow(/secret|hidden|private|GET \/list"\)/);
});

it('reports pending lanes on a skipped ordinary guard without mixing sessions', async () => {
  const scenario = defineScenario({
    setup() {
      const api = requests<string, void>({ lane: () => 'results' });
      return { api };
    },
    actions: m => ({
      load: () => {
        void m.api.send('data');
      }
    }),
    properties: {
      show: when(
        () => false,
        () => true
      )
    }
  });
  await expect(scenario.replay(['load'], { property: 'show' })).rejects.toThrow(
    'Pending requests: #1 ("results")'
  );
  await expect(scenario.replay([], { property: 'show' })).rejects.not.toThrow(
    'Pending requests'
  );
});

it('recognizes lane-only guard access after async setup', async () => {
  const scenario = defineScenario({
    async setup() {
      await Promise.resolve();
      const net = requests<string, string>({ lane: () => 'retry' });
      void net.send('payload');
      return net;
    },
    actions: () => ({}),
    properties: {
      ready: when(
        net => net.pendingIn('retry') === 0,
        () => true
      )
    }
  });
  await expect(scenario.replay([], { property: 'ready' })).rejects.toThrow(
    'Pending requests: #1 ("retry")'
  );
});
