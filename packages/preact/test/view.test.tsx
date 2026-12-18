// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { autoModel, defineModel } from '@preact-bombadil/signals';
import { defineModelView, check } from 'preact-bombadil';

function create() {
  const count = signal(0);
  return {
    count,
    increment() {
      count.value++;
    }
  };
}
type Counter = ReturnType<typeof create>;
const model = autoModel({ create });

it('catches a missing subscription without a user-written assertion', async () => {
  function View({ m }: { m: Counter }) {
    return <output>{m.count.peek()}</output>;
  }
  const stale = defineModelView(model, { render: m => <View m={m} /> });
  await expect(check(stale, { seed: 12 })).rejects.toMatchObject({
    property: 'matchesFreshRender',
    steps: ['increment'],
    message: expect.stringMatching(/Mounted: .*0.*Fresh: .*1/)
  });
  const healthy = defineModelView(model, {
    render: m => <output>{m.count.value}</output>
  });
  await healthy.replay(['increment', 'increment']);
  expect(document.body.childElementCount).toBe(0);
});

it('compares live form state even with equal serialized markup', async () => {
  const scenario = defineModelView(model, {
    render: m => <input value={m.count.peek()} />
  });
  await expect(scenario.replay(['increment'])).rejects.toMatchObject({
    property: 'matchesFreshRender'
  });
});

it('can drive clicks alone and project only model-owned output', async () => {
  function Panel({ m }: { m: Counter }) {
    const [local, set] = useState(false);
    return (
      <>
        <button
          onClick={() => {
            m.increment();
            set(true);
          }}
        >
          {local ? 'done' : 'go'}
        </button>
        <output>{m.count.value}</output>
      </>
    );
  }
  const scenario = defineModelView(model, {
    render: m => <Panel m={m} />,
    actions: ({ click, screen }) => ({ go: click(screen.getByRole('button')) }),
    project: root => root.querySelector('output')!.textContent,
    properties: {
      inSync: ({ root, model }) =>
        Number(root.querySelector('output')!.textContent) === model.count.peek()
    }
  });
  await scenario.replay(['go', 'go']);
  // @ts-expect-error explicit UI actions replace model actions
  await expect(scenario.replay(['increment'])).rejects.toMatchObject({
    name: 'InvalidStep'
  });
});

it('keeps model properties, awaits setup, and unmounts both roots before disposal', async () => {
  let live = 0;
  let disposedAt = -1;
  function View() {
    useEffect(() => {
      live++;
      return () => {
        live--;
      };
    }, []);
    return <p>ok</p>;
  }
  const scenario = defineModelView(
    defineModel({
      create: async () => ({
        ...create(),
        [Symbol.dispose]() {
          disposedAt = live;
        }
      }),
      actions: m => ({ increment: m.increment }),
      properties: { one: m => m.count.peek() < 2 }
    }),
    { render: () => <View /> }
  );
  await expect(scenario.replay(['increment', 'increment'])).rejects.toMatchObject({
    property: 'one'
  });
  expect(disposedAt).toBe(0);
  expect(document.body.childElementCount).toBe(0);
});
