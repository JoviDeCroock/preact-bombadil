import { expect, it } from 'vitest';
import { catalog, choose, defineScenario } from '@preact-bombadil/core';

function machine(limit = 2) {
  let active = 0;
  let created = 0;
  const scenario = defineScenario({
    setup(scope) {
      expect(active++).toBe(0);
      created++;
      scope.onCleanup(() => active--);
      return { data: { count: 0 } };
    },
    observe: ctx => ctx.data,
    actions: ({ data }) => ({
      increment: data.count < 2 && (() => data.count++),
      jump: choose([0, 2], n => (data.count = n))
    }),
    properties: { limit: ({ data }) => data.count <= limit }
  });
  return { scenario, active: () => active, created: () => created };
}
it('enumerates a finite graph in shortest-path order with independent fixtures', async () => {
  const { scenario, active, created } = machine();
  const graph = await catalog(scenario);
  expect(graph.truncated).toBeNull();
  expect(graph.states.map(s => [s.snapshot, s.steps])).toEqual([
    [{ count: 0 }, []],
    [{ count: 1 }, ['increment']],
    [{ count: 2 }, [['jump', 2]]]
  ]);
  expect(graph.transitions).toHaveLength(8);
  expect(graph.transitions).toContainEqual({ from: 2, step: ['jump', 0], to: 0 });
  expect(created()).toBe(9);
  expect(active()).toBe(0);
  for (const state of graph.states) await scenario.replay(state.steps);
});
it('reports exact limits and preserves failures at the frontier', async () => {
  for (const name of ['maxStates', 'maxDepth', 'maxTransitions']) {
    const { scenario, active } = machine();
    expect((await catalog(scenario, { [name]: 1 })).truncated).toBe(name);
    expect(active()).toBe(0);
  }
  const { scenario, active } = machine(1);
  await expect(catalog(scenario)).rejects.toMatchObject({
    property: 'limit',
    steps: [['jump', 2]]
  });
  expect(active()).toBe(0);
  await expect(catalog(scenario, { maxStates: 0 })).rejects.toThrow('maxStates');
});
it('distinguishes hidden guards even when the projection stays constant', async () => {
  const scenario = defineScenario({
    setup: () => ({ ready: false }),
    observe: () => null,
    actions: ctx => ({ start: !ctx.ready && (() => (ctx.ready = true)) }),
    properties: { ok: () => true }
  });
  expect((await catalog(scenario)).states.map(s => s.enabled)).toEqual([['start'], []]);
});
it('rejects divergent prefixes and missing or lossy observations', async () => {
  let generation = 0;
  const base = {
    setup: () => ({ id: generation++ }),
    actions: () => ({ go: () => {} }),
    properties: { ok: () => true }
  };
  await expect(catalog(defineScenario(base))).rejects.toThrow('Provide observe');
  await expect(catalog(defineScenario({ ...base, observe: () => NaN }))).rejects.toThrow(
    'Observing state'
  );
  await expect(catalog(defineScenario({ ...base, observe: m => m.id }))).rejects.toThrow(
    'nondeterminism'
  );
});

it('rejects guards that change state while listing the edges of a graph', async () => {
  const scenario = defineScenario({
    setup: () => ({ n: 0 }),
    actions: m => ({ run: ++m.n > 0 && (() => {}) }),
    observe: m => m.n,
    properties: { ok: () => true }
  });
  await expect(catalog(scenario)).rejects.toThrow(
    'Observation changed while listing actions'
  );
});
