import { expect, it } from 'vitest';
import { check, choose, defineScenario, minimize } from '@preact-bombadil/core';

it('rejects vacuous passes and lets callers require critical actions', async () => {
  const terminal = defineScenario({
    setup: () => null,
    actions: () => ({ skip: false }),
    properties: { ok: () => true }
  });
  await expect(check(terminal)).rejects.toThrow('No actions ran');
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({ noop: () => {}, save: false }),
    properties: { ok: () => true }
  });
  await expect(
    check(scenario, { requireActions: ['save'], runs: 1, steps: 1 })
  ).rejects.toThrow('save');
});

it('balances action names before picking one of many inputs', async () => {
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({
      reset: () => {},
      select: choose(
        Array.from({ length: 50 }, (_, i) => i),
        () => {}
      )
    }),
    properties: { ok: () => true }
  });
  const result = await check(scenario, { runs: 20, steps: 50, seed: 98 });
  expect(result.hits.reset).toBeGreaterThan(400);
  expect(result.hits.select).toBeGreaterThan(400);
});

it('keeps the original counterexample when a candidate throws instead of returning false', async () => {
  const scenario = defineScenario({
    setup: () => ({ ready: false, fired: false, guard: false }),
    actions: c => ({
      prepare: () => (c.ready = true),
      allow: () => (c.guard = true),
      noise: () => {},
      fire: () => {
        if (!c.guard) throw Error('not ready');
        c.fired = true;
      }
    }),
    properties: {
      target: c => {
        if (!c.fired) return true;
        if (!c.ready) throw Error('panel is null');
        return false;
      }
    }
  });
  const result = await minimize(scenario, 'target', [
    'prepare',
    'noise',
    'allow',
    'fire'
  ]);
  expect(result.steps).toEqual(['prepare', 'allow', 'fire']);
  expect(result.kind).toBe('predicate');
  await expect(scenario.replay(['allow', 'fire'])).rejects.toMatchObject({
    property: 'target',
    kind: 'throw:Error',
    cause: expect.any(Error)
  });
});

it('retains the action, seed, and cause as a replayable crash', async () => {
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({
      oops: () => {
        throw Error('event');
      }
    }),
    properties: { ok: () => true }
  });
  await expect(check(scenario, { seed: 33 })).rejects.toMatchObject({
    name: 'Violation',
    property: 'noActionErrors',
    steps: ['oops'],
    seed: 33,
    run: 1,
    cause: expect.objectContaining({ message: 'event' })
  });
});

it('does not shrink to a different crash, even in the same action', async () => {
  const scenario = defineScenario({
    setup: () => ({ armed: false }),
    actions: state => ({
      noise: () => {},
      arm: () => (state.armed = true),
      submit: () => {
        throw Error(state.armed ? 'failed to save' : 'missing field');
      }
    }),
    properties: { ok: () => true }
  });
  const crash = await minimize(scenario, 'noActionErrors', ['noise', 'arm', 'submit']);
  expect(crash.steps).toEqual(['arm', 'submit']);
  expect(crash.message).toContain('failed to save');
});

it('still reports a broken action query as a fixture error', async () => {
  const scenario = defineScenario({
    setup: () => null,
    actions: () => {
      throw new Error('missing target');
    },
    properties: { ok: () => true }
  });
  await expect(check(scenario, { seed: 3 })).rejects.toMatchObject({
    name: 'ScenarioError',
    phase: 'Enumerating actions',
    seed: 3,
    steps: []
  });
});

it('preserves primary failures alongside cleanup errors', async () => {
  const scenario = defineScenario({
    setup({ onCleanup }) {
      onCleanup(() => {
        throw Error('teardown');
      });
      return { ready: true };
    },
    actions: c => ({ break: () => (c.ready = false) }),
    properties: { ready: c => c.ready }
  });
  await expect(scenario.replay(['break'])).rejects.toMatchObject({
    property: 'ready',
    steps: ['break'],
    cleanupError: expect.any(Error)
  });
});

it('identifies run-to-run state leakage and retains the original seed and steps', async () => {
  let leaked = false;
  const scenario = defineScenario({
    setup: () => null,
    actions: () => ({ leak: () => (leaked = true) }),
    properties: { ok: () => !leaked }
  });
  await expect(check(scenario, { seed: 72 })).rejects.toMatchObject({
    name: 'Unconfirmed',
    seed: 72,
    run: 1,
    steps: ['leak'],
    original: expect.objectContaining({ steps: ['leak'] })
  });
});

it('weights names independently of the size of their input domains', async () => {
  const scenario = defineScenario({
    setup: () => null,
    weights: { pick: 9 },
    actions: () => ({ idle: choose([1, 2, 3, 4], () => {}), pick: () => {} }),
    properties: { ok: () => true }
  });
  const result = await check(scenario, { seed: 12, runs: 1, steps: 500 });
  expect(result.hits.pick).toBeGreaterThan(420);
  expect(result.hits.idle).toBeGreaterThan(20);
});
