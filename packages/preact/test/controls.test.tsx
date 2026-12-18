// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { signal } from '@preact/signals';
import { autoModel } from '@preact-bombadil/signals';
import { catalog, check, defineModelView } from 'preact-bombadil';

function create() {
  const n = signal(0);
  return {
    n,
    add() {
      n.value++;
    },
    remove() {
      n.value--;
    },
    set(value: number) {
      n.value = value;
    }
  };
}
const model = autoModel({
  create,
  when: { add: m => m.n.peek() < 2, remove: m => m.n.peek() > 0 },
  inputs: { set: [[2]] }
});
const controls = {
  add: 'Add',
  remove: 'Remove',
  set: [{ input: [2], target: 'Max' }]
} as const;
function panel(m: ReturnType<typeof create>) {
  return (
    <>
      <output>{m.n.value}</output>
      <button disabled={m.n.value >= 2} onClick={m.add}>
        Add
      </button>
      <button disabled={m.n.value === 0} onClick={m.remove}>
        Remove
      </button>
      <button onClick={() => m.set(2)}>Max</button>
    </>
  );
}

it('explores a live view with guarded buttons and parameterized inputs', async () => {
  const scenario = defineModelView(model, {
    render: panel,
    controls,
    project: root => root.querySelector('output')!.textContent
  });
  const result = await catalog(scenario);
  expect(result.truncated).toBeNull();
  expect(result.states.map(s => s.snapshot)).toEqual(
    [0, 1, 2].map(n => ({ model: { n }, view: String(n) }))
  );
  expect(result.states[2]?.steps).toEqual([['set', [2]]]);
  expect(result.transitions).toHaveLength(7);
  await scenario.replay(['add', ['set', [2]], 'remove']);
  expect(document.body.children).toHaveLength(0);
});

it.each(['disconnected', 'wrong', 'double'])(
  'catches %s handlers even though both renders agree',
  async bug => {
    const scenario = defineModelView(model, {
      render: m => (
        <button
          onClick={
            bug === 'disconnected'
              ? undefined
              : bug === 'wrong'
                ? m.remove
                : () => {
                    m.add();
                    m.add();
                  }
          }
        >
          Add
        </button>
      ),
      controls: { add: 'Add' }
    });
    await expect(check(scenario, { seed: 12 })).rejects.toMatchObject({
      property: 'matchesModelCommand',
      steps: ['add'],
      message: expect.stringContaining('Expected model: {"n":1}')
    });
  }
);

it('catches the wrong argument, and verifies that inline wrappers can work', async () => {
  const scenario = defineModelView(model, {
    render: m => <button onClick={() => m.set(1)}>Max</button>,
    controls: { set: [{ input: [2], target: s => s.queryByText('Max') }] }
  });
  await expect(scenario.replay([['set', [2]]])).rejects.toMatchObject({
    property: 'matchesModelCommand'
  });
});

it('reports missing and spuriously enabled controls at the exact transition', async () => {
  const extra = defineModelView(model, {
    render: () => <button>Remove</button>,
    controls: { remove: 'Remove' }
  });
  await expect(extra.replay([])).rejects.toMatchObject({
    property: 'controlsMatchModel',
    steps: []
  });
  const missing = defineModelView(model, {
    render: m => (
      <>
        <button onClick={m.add}>Add</button>
        <button aria-disabled="true">Remove</button>
      </>
    ),
    controls: { add: 'Add', remove: 'Remove' }
  });
  await expect(missing.replay(['add'])).rejects.toMatchObject({
    property: 'controlsMatchModel',
    steps: ['add']
  });
});

it('keeps fresh-render checks independent when the handler is correct', async () => {
  const stale = defineModelView(model, {
    render: m => <button onClick={m.add}>Value {m.n.peek()}</button>,
    controls: { add: s => s.queryByRole('button') }
  });
  await expect(stale.replay(['add'])).rejects.toMatchObject({
    property: 'matchesFreshRender'
  });
});

it('disposes both instances and rejects shared state', async () => {
  const dispose = vi.fn();
  const owned = autoModel({
    create: () => ({ ...create(), [Symbol.dispose]: dispose }),
    inputs: { set: false }
  });
  const paired = defineModelView(owned, { render: panel, controls: { add: 'Add' } });
  await paired.replay(['add']);
  expect(dispose).toHaveBeenCalledTimes(2);
  const shared = create();
  const broken = autoModel({ create: () => ({ ...shared }), inputs: { set: false } });
  await expect(
    defineModelView(broken, { render: panel, controls: { add: 'Add' } }).replay(['add'])
  ).rejects.toThrow('shared signals');
  expect(document.body.children).toHaveLength(0);
});

it('checks control keys and tuple signatures at compile time', () => {
  if (false) {
    // @ts-expect-error unknown command
    defineModelView(model, { render: panel, controls: { ad: 'Add' } });
    // @ts-expect-error wrong argument tuple
    defineModelView(model, {
      render: panel,
      controls: { set: [{ input: ['two'], target: 'Max' }] }
    });
    // @ts-expect-error the command requires an input
    defineModelView(model, { render: panel, controls: { set: 'Max' } });
  }
});

it('reports impure guards and properties before exploring a corrupted model', async () => {
  const impure = autoModel({
    create,
    inputs: { set: false },
    when: {
      add: m => {
        m.n.value++;
        return true;
      }
    }
  });
  const guard = defineModelView(impure, { render: panel, controls: { add: 'Add' } });
  await expect(guard.replay([])).rejects.toMatchObject({
    property: 'observationsArePure',
    message: expect.stringContaining('reference model')
  });
  const property = defineModelView(model, {
    render: () => <button>Add</button>,
    controls: { add: 'Add' },
    properties: {
      bad: ({ model }) => {
        model.add();
        return true;
      }
    }
  });
  await expect(property.replay([])).rejects.toMatchObject({
    property: 'observationsArePure',
    message: expect.stringContaining('mounted model')
  });
});
