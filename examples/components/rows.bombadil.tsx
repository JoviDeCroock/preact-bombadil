import { useState } from 'preact/hooks';
import { callback, defineComponent } from 'preact-bombadil';

function Row({ id, onAdd }: { id: string; onAdd: (id: string) => void }) {
  const [count, setCount] = useState(0);
  return (
    <li>
      <button
        aria-label={`Add to ${id}`}
        onClick={() => {
          setCount(c => c + 1);
          onAdd(id);
        }}
      >
        {count}
      </button>
    </li>
  );
}

export function rowsScenario(stableKeys: boolean) {
  return defineComponent({
    props: () => ({ ids: ['A', 'B', 'C'], onAdd: callback<[string]>() }),
    render: ({ ids, onAdd }) => (
      <ul>
        {ids.map((id, index) => (
          <Row key={stableKeys ? id : index} id={id} onAdd={onAdd} />
        ))}
      </ul>
    ),
    actions: ({ props: { ids }, clickEach, screen, setProps }) => ({
      add: clickEach(ids, id => screen.getByRole('button', { name: `Add to ${id}` })),
      reverse: () => setProps({ ids: ids.slice().reverse() }),
      rotate: () => setProps({ ids: [...ids.slice(1), ids[0]!] }),
      prepend: !ids.includes('D') && (() => setProps({ ids: ['D', ...ids] }))
    }),
    properties: {
      countFollowsItem({ props: { ids, onAdd }, screen }) {
        for (const id of ids) {
          const expected = onAdd.calls.filter(([added]) => added === id).length;
          const shown = screen.getByRole('button', { name: `Add to ${id}` }).textContent;
          if (shown !== String(expected))
            return `Row ${id} shows ${shown} after ${expected} additions`;
        }
        return true;
      }
    }
  });
}

export default rowsScenario(true);
