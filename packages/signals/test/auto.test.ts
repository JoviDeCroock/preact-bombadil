import { expect, it, vi } from 'vitest';
import { computed, createModel, signal } from '@preact/signals-core';
import {
  autoModel,
  catalog,
  check,
  requests,
  defineModel
} from '@preact-bombadil/signals';

const Counter = createModel(() => {
  const count = signal(0);
  return {
    count,
    increment() {
      count.value++;
    },
    set(value: number, tag: string) {
      count.value = tag === 'reset' ? 0 : value;
    },
    fail() {
      throw new Error('excluded');
    }
  };
});
it('discovers wrapped commands, checks guards on every step and replays argument tuples', async () => {
  const scenario = autoModel({
    create: () => new Counter(),
    inputs: {
      set: [
        [3, 'three'],
        [4, 'four']
      ],
      fail: false
    },
    when: { increment: m => m.count.value === 0 },
    properties: { small: m => m.count.value < 4 }
  });
  const session = await scenario.open();
  if (false) {
    scenario.replay(['increment', ['set', [3, 'three']]]);
    // @ts-expect-error a renamed action should break a saved replay
    scenario.replay(['increase']);
    // @ts-expect-error set requires an argument tuple
    scenario.replay(['set']);
    // @ts-expect-error a tuple must match the method signature
    scenario.replay([['set', ['three', 3]]]);
  }
  try {
    expect(session.offers().map(o => o.step)).toEqual([
      'increment',
      ['set', [3, 'three']],
      ['set', [4, 'four']]
    ]);
    await session.step('increment');
    expect(session.offers()).toHaveLength(2);
  } finally {
    await session.dispose();
  }
  await expect(check(scenario, { seed: 12 })).rejects.toMatchObject({
    property: 'small',
    steps: [['set', [4, 'four']]]
  });
});
it('reports the path to an invalid derived value and disposes each fresh model', async () => {
  const dispose = vi.fn();
  const create = () => {
    const n = signal(1);
    return {
      n,
      stats: { ratio: computed(() => ({ value: 1 / n.value })) },
      decrement() {
        this.n.value--;
      },
      [Symbol.dispose]: dispose
    };
  };
  const scenario = autoModel({ create });
  await expect(scenario.replay(['decrement'])).rejects.toThrow(
    'model.stats.ratio.value is Infinity'
  );
  await scenario.replay([]);
  expect(dispose).toHaveBeenCalledTimes(2);
});
it('checks unread computed signals, skips getters and handles cycles', async () => {
  const n = signal(0);
  const model = {
    get bad() {
      throw Error('getter');
    },
    cycle: {} as object,
    stats: computed(() => {
      if (n.value) throw Error('invalid');
      return NaN;
    }),
    change() {
      n.value++;
    }
  };
  model.cycle = model;
  await expect(
    autoModel({ create: () => model, allowNonFinite: true }).replay(['change'])
  ).rejects.toThrow('Reading model.stats failed: Error: invalid');
});
it('rejects typos and omitted required arguments in untyped inputs', async () => {
  const create = () => ({ n: signal(0), update(_n: number) {} });
  // @ts-expect-error a required argument needs a domain, even on a wrapped model
  autoModel({ create: () => new Counter() });
  // @ts-expect-error incorrect tuple
  autoModel({ create, inputs: { update: [['1']] } });
  await expect(
    // @ts-expect-error JS callers might supply scalar inputs
    autoModel({ create, inputs: { update: [1] } }).replay([['update', [1]]])
  ).rejects.toThrow('argument tuples for inputs.update');
  // @ts-expect-error simulate a JS caller
  await expect(autoModel({ create }).replay(['update'])).rejects.toThrow('inputs.update');
  await expect(
    // @ts-expect-error typo
    autoModel({ create, inputs: { updat: false } }).replay(['update'])
  ).rejects.toThrow('Unknown model method');
});

it('discovers state-dependent tuples and replays the shortest path to each subset', async () => {
  const Basket = createModel(() => {
    const ids = signal(['a', 'b']);
    return {
      ids,
      details: { count: computed(() => ids.value.length) },
      remove(id: string) {
        ids.value = ids.value.filter(current => current !== id);
      }
    };
  });
  const scenario = autoModel({
    create: () => new Basket(),
    inputs: { remove: m => m.ids.peek().map(id => [id] as const) }
  });
  const { states, transitions, truncated } = await catalog(scenario);
  expect(truncated).toBeNull();
  expect(states).toHaveLength(4);
  expect(transitions).toHaveLength(4);
  expect(states.at(-1)).toEqual({
    snapshot: { ids: [], 'details.count': 0 },
    steps: [
      ['remove', ['a']],
      ['remove', ['b']]
    ],
    enabled: []
  });
  await scenario.replay(states.at(-1)!.steps);
  await expect(
    scenario.replay([
      ['remove', ['a']],
      ['remove', ['a']]
    ])
  ).rejects.toMatchObject({ name: 'InvalidStep' });
});

it('requires explicit projections for non-JSON data only when observed', async () => {
  const create = () => ({ ids: signal(new Set([1])), reset() {} });
  const scenario = autoModel({ create });
  await scenario.replay(['reset']);
  await expect(catalog(scenario)).rejects.toThrow('Signal ids needs a JSON projection');
  const projected = autoModel({ create, observe: m => [...m.ids.peek()] });
  expect((await catalog(projected)).states[0]?.snapshot).toEqual([1]);
});

it('starts background loads and checks rejections when another action responds', async () => {
  const scenario = autoModel({
    create() {
      const api = requests<string, string>();
      const value = signal('');
      return {
        value,
        async load() {
          value.value = await api.send('query');
        },
        respond() {
          api.resolve(1, 'done');
        },
        fail() {
          api.reject(1, new Error('offline'));
        }
      };
    },
    background: ['load'],
    properties: { ok: m => m.value.value !== 'done' }
  });
  await expect(scenario.replay(['load', 'respond'])).rejects.toMatchObject({
    property: 'ok'
  });
  await expect(scenario.replay(['load', 'fail'])).rejects.toThrow('offline');
});

it('can require explicit domains for methods whose arity was erased', async () => {
  const scenario = autoModel({
    create: () => new Counter(),
    explicitInputs: true,
    inputs: { set: false, fail: false }
  });
  await expect(scenario.replay(['increment'])).rejects.toThrow('inputs.increment');
});

it('catalogues plain state and outstanding requests even with identical offers', async () => {
  const scenario = defineModel({
    create: () => ({ api: requests<string, string>(), active: false, view: signal(0) }),
    actions: m => ({
      toggle: () => {
        m.active = !m.active;
      },
      send: () => {
        if (!m.api.pending.length) void m.api.send('x');
      }
    }),
    properties: { ok: () => true }
  });
  expect((await catalog(scenario)).states).toHaveLength(4);
});
