import { useState } from 'preact/hooks';
import { defineComponent, choose } from 'preact-bombadil';

function Quantity({ max }: { max: number }) {
  const [count, setCount] = useState(0);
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

// Deliberate bug. The buttons enforce max, but the parent can lower it after a click.
export default defineComponent({
  props: () => ({ max: 3 }),
  render: props => <Quantity {...props} />,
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
