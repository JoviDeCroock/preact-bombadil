import { signal } from '@preact/signals';
import { autoModel } from '@preact-bombadil/signals';
import { defineModelView } from 'preact-bombadil';

export const stepper = autoModel({
  create() {
    const quantity = signal(0);
    return {
      quantity,
      add() {
        quantity.value++;
      },
      remove() {
        quantity.value--;
      },
      set(n: number) {
        quantity.value = n;
      }
    };
  },
  inputs: { set: [[2]] },
  when: {
    add: m => m.quantity.peek() < 2,
    remove: m => m.quantity.peek() > 0
  },
  properties: { inRange: m => m.quantity.peek() >= 0 && m.quantity.peek() <= 2 }
});

export function stepperView(connected: boolean) {
  return defineModelView(stepper, {
    render: m => (
      <>
        <button disabled={m.quantity.value === 0} onClick={m.remove}>
          Remove
        </button>
        <output>{m.quantity.value}</output>
        <button disabled={m.quantity.value === 2} onClick={connected ? m.add : undefined}>
          Add
        </button>
        <button onClick={() => m.set(2)}>Max</button>
      </>
    ),
    controls: {
      add: 'Add',
      remove: 'Remove',
      set: [{ input: [2], target: 'Max' }]
    },
    project: root => root.querySelector('output')!.textContent
  });
}

export default stepperView(true);
