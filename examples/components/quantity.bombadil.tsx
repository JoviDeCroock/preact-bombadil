import { useState } from 'preact/hooks';
import { defineComponent, choose } from 'preact-bombadil';

function Quantity({ max, clamp }: { max: number; clamp: boolean }) {
  const [count, setCount] = useState(0);
  if (clamp && count > max) setCount(max);
  return (
    <>
      <output>{count}</output>
      <button disabled={count >= max} onClick={() => setCount(count + 1)}>
        Add
      </button>
      <button disabled={count === 0} onClick={() => setCount(count - 1)}>
        Remove
      </button>
    </>
  );
}

export function quantityScenario(clamp: boolean) {
  return defineComponent({
    props: () => ({ max: 3 }),
    render: props => <Quantity {...props} clamp={clamp} />,
    actions: ({ screen, click, setProps }) => ({
      add: click(screen.getByRole('button', { name: 'Add' })),
      remove: click(screen.getByRole('button', { name: 'Remove' })),
      setLimit: choose([0, 1, 3], max => setProps({ max }))
    }),
    properties: {
      withinLimit({ screen, props }) {
        const count = Number(screen.getByRole('status').textContent);
        return count <= props.max || `Count ${count} exceeds limit ${props.max}`;
      }
    }
  });
}

export default quantityScenario(true);
