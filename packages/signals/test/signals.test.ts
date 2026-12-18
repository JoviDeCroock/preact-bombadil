import { expect, it, vi, expectTypeOf } from 'vitest';
import {
  signal,
  computed,
  createModel,
  effect,
  batch,
  asyncComputed
} from '@preact/signals-core';
import {
  check,
  choose,
  defineModel,
  snapshot,
  snapshotAsync,
  record,
  requests
} from '@preact-bombadil/signals';

it('distinguishes rejection with undefined from success without subscribing', async () => {
  const token = signal(1);
  const api = requests<number, string | undefined>();
  const result = asyncComputed(() => api.send(token.value));
  const observer = vi.fn();
  const stop = effect(() => observer(snapshotAsync(result)));
  try {
    expectTypeOf(snapshotAsync(result).value).toEqualTypeOf<string | undefined>();
    expect(snapshotAsync(result)).toEqual({
      pending: true,
      settled: false,
      failed: false,
      value: undefined,
      error: undefined
    });
    api.reject(1, undefined);
    await result.settlement;
    expect(snapshotAsync(result)).toMatchObject({
      pending: false,
      settled: true,
      failed: true,
      error: undefined
    });
    token.value++;
    api.resolve(2, undefined);
    await result.settlement;
    expect(snapshotAsync(result)).toMatchObject({
      pending: false,
      settled: true,
      failed: false,
      value: undefined
    });
    expect(observer).toHaveBeenCalledOnce();
  } finally {
    stop();
    result.dispose();
  }
});

it('tests model methods with no browser and stops captured effects per attempt', async () => {
  const changes = vi.fn();
  const price = signal(10);
  const cleanup = vi.fn();
  const Cart = createModel(() => {
    const quantity = signal(0);
    const total = computed(() => quantity.value * price.value);
    effect(() => {
      changes(price.value);
      return cleanup;
    });
    return {
      quantity,
      summary: { total },
      add(n: number) {
        quantity.value += n;
      },
      clear() {
        quantity.value = 0;
      }
    };
  });
  const scenario = defineModel({
    create: () => new Cart(),
    actions: cart => ({ add: choose([1, 2], cart.add), clear: cart.clear }),
    properties: {
      correctTotal: cart => {
        const state = snapshot(cart);
        expectTypeOf(state).toEqualTypeOf<{
          quantity: number;
          summary: { total: number };
        }>();
        return state.summary.total === state.quantity * 10;
      }
    }
  });
  expect(typeof document).toBe('undefined');
  expect(await check(scenario, { seed: 7, steps: 20, runs: 5 })).toMatchObject({
    seed: 7,
    runs: 5,
    actions: 100
  });
  price.value = 11;
  expect(changes).toHaveBeenCalledTimes(5);
  expect(cleanup).toHaveBeenCalledTimes(5);
});

it('preserves batch boundaries and unsubscribes after a failure', async () => {
  const count = signal(1);
  let observations: readonly number[] = [];
  let doubles: readonly number[] = [];
  const scenario = defineModel({
    create(scope) {
      observations = record(scope, count);
      doubles = record(scope, () => count.value * 2);
      return { count };
    },
    actions: ({ count }) => ({
      update: () =>
        batch(() => {
          count.value++;
          count.value++;
        })
    }),
    properties: { small: ({ count }) => count.value <= 2 }
  });
  await expect(scenario.replay(['update'])).rejects.toMatchObject({ property: 'small' });
  count.value = 100;
  expect(observations).toEqual([1, 3]);
  expect(doubles).toEqual([2, 6]);
});

it('reads without subscribing and does not invoke model actions', () => {
  const name = signal('Pat');
  const method = vi.fn();
  const observer = vi.fn();
  const stop = effect(() => {
    observer(snapshot({ name, method }));
  });
  name.value = 'Sam';
  stop();
  expect(observer).toHaveBeenCalledExactlyOnceWith({ name: 'Pat' });
  expect(method).not.toHaveBeenCalled();
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  expect(() => snapshot(cyclic)).toThrow('Cyclic');
});

it('shrinks a deliberately stale computed total down to a single price change', async () => {
  const scenario = defineModel({
    create() {
      const price = signal(1);
      const quantity = signal(1);
      const total = computed(() => quantity.value * price.peek());
      return { price, quantity, total };
    },
    actions: cart => ({
      add: () => cart.quantity.value++,
      raise: () => cart.price.value++
    }),
    properties: {
      totalMatches: cart => cart.total.value === cart.price.value * cart.quantity.value
    }
  });
  await expect(check(scenario, { seed: 17 })).rejects.toMatchObject({
    property: 'totalMatches',
    steps: ['raise']
  });
});

it('preserves shape and nonreactive fields in nested snapshots', () => {
  const created = new Date(0);
  const fees = new Map([['fee', 1]]);
  const value = snapshot({
    id: 42,
    empty: null,
    created,
    fees,
    rows: [
      { count: signal(3), add() {} },
      { count: signal(5), add() {} }
    ]
  });
  expectTypeOf(value).toEqualTypeOf<{
    id: number;
    empty: null;
    created: Date;
    fees: Map<string, number>;
    rows: Array<{ count: number }>;
  }>();
  expect(value).toEqual({
    id: 42,
    empty: null,
    created,
    fees,
    rows: [{ count: 3 }, { count: 5 }]
  });
});

it('waits for a long promise chain triggered by an action before checking its state', async () => {
  const model = defineModel({
    create() {
      const value = signal('idle');
      const api = requests<string, string>();
      api.send('active').then(async response => {
        for (let i = 0; i < 30; i++) await Promise.resolve();
        value.value = response;
      });
      return { value, api };
    },
    actions: ({ api }) => ({ respond: () => api.resolve(1, 'stale') }),
    properties: { current: ({ value }) => value.value !== 'stale' }
  });
  await expect(model.replay(['respond'])).rejects.toMatchObject({
    property: 'current',
    steps: ['respond']
  });
});
