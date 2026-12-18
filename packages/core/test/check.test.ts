import { expect, it } from 'vitest';
import {
  check,
  choose,
  confirm,
  defineScenario,
  minimize,
  Unconfirmed
} from '@preact-bombadil/core';

function recording() {
  const history: number[][] = [];
  const scenario = defineScenario({
    setup() {
      const values: number[] = [];
      history.push(values);
      return values;
    },
    actions: values => ({
      push: values.length < 6 && choose([1, 2, 3, 4], n => values.push(n))
    }),
    properties: { bounded: values => values.length <= 6 }
  });
  return { scenario, history };
}

it('makes the seed reproducible and respects terminal states', async () => {
  const first = recording();
  const second = recording();
  expect(await check(first.scenario, { seed: 1, runs: 4 })).toMatchObject({
    seed: 1,
    runs: 4,
    actions: 24
  });
  await check(second.scenario, { seed: 1, runs: 4 });
  expect(second.history).toEqual(first.history);
  expect(first.history[0]).not.toEqual(first.history[1]);
  await expect(check(first.scenario, { runs: 0 })).rejects.toThrow('runs');
});

it('minimizes only valid sequences failing the intended property', async () => {
  const scenario = defineScenario({
    setup: () => ({ loggedIn: false, ready: false, paid: false, broken: false }),
    actions: c => ({
      login: () => {
        c.loggedIn = true;
      },
      unrelated: () => {},
      ready: () => {
        c.ready = true;
      },
      pay:
        c.loggedIn &&
        (() => {
          c.paid = true;
        }),
      submit: () => {
        c.broken = true;
      }
    }),
    properties: {
      different: c => !c.broken || c.ready,
      target: c => !c.broken || !c.paid
    }
  });
  const result = await minimize(scenario, 'target', [
    'unrelated',
    'ready',
    'login',
    'pay',
    'unrelated',
    'submit'
  ]);
  expect(result.steps).toEqual(['ready', 'login', 'pay', 'submit']);
  await expect(confirm(scenario, 'target', ['submit'])).rejects.toThrow(Unconfirmed);
  await expect(confirm(scenario, 'target', ['login'])).rejects.toThrow(Unconfirmed);
  await expect(confirm(scenario, 'target', ['pay'])).rejects.toThrow(Unconfirmed);
});

it('reports a concrete counterexample and reproducible seed from check', async () => {
  const scenario = defineScenario({
    setup: () => ({ n: 0 }),
    actions: c => ({ increment: () => c.n++, noop: () => {} }),
    properties: { limit: c => c.n < 2 }
  });
  await expect(check(scenario, { seed: 42 })).rejects.toMatchObject({
    property: 'limit',
    steps: ['increment', 'increment'],
    message: expect.stringContaining('Seed 42')
  });
});

it('checks initial violations even without actions', async () => {
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({}),
    properties: { exists: () => false }
  });
  await expect(check(scenario)).rejects.toMatchObject({ steps: [], property: 'exists' });
});

it('never accepts a different exception as a property failure', async () => {
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({
      fail: () => {
        throw Error('action');
      }
    }),
    properties: { exists: () => true }
  });
  await expect(check(scenario)).rejects.toThrow('action');
  await expect(confirm(scenario, 'exists', ['fail'])).rejects.toThrow(Unconfirmed);
});
