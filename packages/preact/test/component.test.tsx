// @vitest-environment jsdom
import { expect, expectTypeOf, it, vi } from 'vitest';
import { useState, useEffect } from 'preact/hooks';
import { callback, choose, defineComponent, minimize } from 'preact-bombadil';
import { signal, computed } from '@preact/signals';

it('drives accessible queries, props, callbacks and passive effects in an isolated root', async () => {
  let live = 0;
  let submissions = 0;
  function Counter({
    disabled,
    onChange
  }: {
    disabled: boolean;
    onChange: (n: number) => void;
  }) {
    const [n, setN] = useState(0);
    useEffect(() => {
      live++;
      return () => {
        live--;
      };
    }, []);
    return (
      <button
        disabled={disabled}
        onClick={() => {
          setN(n + 1);
          onChange(n + 1);
        }}
      >
        {n}
      </button>
    );
  }
  const scenario = defineComponent({
    props: () => ({ disabled: false, onChange: callback<[number]>(() => submissions++) }),
    render: props => <Counter {...props} />,
    actions: ({ click, screen, mounted, setProps, unmount, remount }) => ({
      increment: click(screen.queryByRole('button')),
      disabled: choose([false, true], disabled => setProps({ disabled })),
      unmount: mounted && unmount,
      mount: !mounted && remount
    }),
    properties: {
      ownsEffect: ({ mounted }) => live === Number(mounted),
      reportsCount: ({ props, screen, mounted }) =>
        !mounted ||
        Number(screen.getByRole('button').textContent) ===
          (props.onChange.calls.at(-1)?.[0] ?? 0)
    }
  });
  const session = await scenario.open();
  await session.step('increment');
  await session.step(['disabled', true]);
  expect(session.offers().map(x => x.step)).not.toContain('increment');
  await session.step('unmount');
  expect(document.querySelector('button')).toBeNull();
  await session.dispose();
  await scenario.replay(['unmount', 'mount', 'increment']);
  expect(live).toBe(0);
  expect(submissions).toBe(2);
  expect(document.body.children).toHaveLength(0);
});

it('removes its root and runs registered cleanups if initial rendering fails', async () => {
  const cleanup = vi.fn();
  const scenario = defineComponent({
    props: ({ onCleanup }) => {
      onCleanup(cleanup);
      return {};
    },
    render: () => {
      throw new Error('render');
    },
    actions: () => ({}),
    properties: { ok: () => true }
  });
  await expect(scenario.open()).rejects.toThrow('render');
  expect(cleanup).toHaveBeenCalledOnce();
  expect(document.body.children).toHaveLength(0);
});

it('retains semantic IDs for click targets after reordering', async () => {
  const clicked: string[] = [];
  const scenario = defineComponent({
    props: () => ({ ids: ['A', 'B'] }),
    render: ({ ids }) => (
      <div>
        {ids.map(id => (
          <button key={id} onClick={() => clicked.push(id)}>
            {id}
          </button>
        ))}
      </div>
    ),
    actions: ({ clickEach, screen, props, setProps }) => ({
      reorder: () => setProps({ ids: props.ids.slice().reverse() }),
      select: clickEach(props.ids, id => screen.getByRole('button', { name: id }))
    }),
    properties: { present: ({ screen }) => screen.getAllByRole('button').length === 2 }
  });
  await scenario.replay([['select', 'A'], 'reorder', ['select', 'A']]);
  if (false) {
    // @ts-expect-error clickEach actions require an ID
    await scenario.replay(['select']);
    // @ts-expect-error this list uses string IDs
    await scenario.replay([['select', 1]]);
  }
  expect(clicked).toEqual(['A', 'A']);
});

it('sees signal updates and shrinks a stale view without retaining prior fixtures', async () => {
  function View({ total }: { total: { peek(): number } }) {
    return <output>{total.peek()}</output>;
  }
  const scenario = defineComponent({
    props: () => {
      const count = signal(1);
      return { count, total: computed(() => count.value * 2) };
    },
    render: ({ total }) => <View total={total} />,
    actions: ({ props }) => ({ increment: () => props.count.value++, noop: () => {} }),
    properties: {
      matches: ({ props, screen }) =>
        Number(screen.getByRole('status').textContent) === props.total.value
    }
  });
  const failure = await minimize(scenario, 'matches', ['noop', 'increment']);
  expect(failure.steps).toEqual(['increment']);
  expect(document.body.children).toHaveLength(0);
});

it('waits for user interactions before observing and avoids double-firing a native click', async () => {
  const clicked = vi.fn();
  const scenario = defineComponent({
    render: () => <button onClick={clicked}>go</button>,
    actions: ({ screen, click }) => ({ go: click(screen.getByRole('button')) }),
    properties: { atMostOnce: () => clicked.mock.calls.length <= 1 }
  });
  const session = await scenario.open();
  const target = session.offers()[0]!.target as HTMLButtonElement;
  const action = session.step('go', { target, complete: Promise.resolve() });
  target.click();
  await action;
  await session.dispose();
  expect(clicked).toHaveBeenCalledOnce();
});

it('sees controls rendered into a portal and removes them on disposal', async () => {
  const { createPortal } = await import('preact');
  function Dialog() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open &&
          createPortal(
            <dialog open>
              <button onClick={() => setOpen(false)}>Close</button>
            </dialog>,
            document.body
          )}
      </>
    );
  }
  const scenario = defineComponent({
    render: () => <Dialog />,
    actions: ({ click, screen }) => ({
      open: click(screen.getByRole('button', { name: 'Open' })),
      close: click(screen.queryByRole('button', { name: 'Close' }))
    }),
    properties: { oneDialog: ({ screen }) => screen.queryAllByRole('dialog').length <= 1 }
  });
  await scenario.replay(['open', 'close', 'open']);
  expect(document.body.children).toHaveLength(0);
});

it('offers only interactive clicks, including explicitly aria-disabled but clickable controls', async () => {
  const scenario = defineComponent({
    render: () => (
      <>
        <button disabled>Disabled</button>
        <div inert>
          <button>Inert</button>
        </div>
        <button hidden>Hidden</button>
        <div style={{ display: 'none' }}>
          <button>Invisible</button>
        </div>
        <button style={{ pointerEvents: 'none' }}>No pointer</button>
        <button aria-disabled="true">Custom guard</button>
      </>
    ),
    actions: ({ click, root }) =>
      Object.fromEntries(
        Array.from(root.querySelectorAll('button'), el => [el.textContent!, click(el)])
      ),
    properties: { ok: () => true }
  });
  const session = await scenario.open();
  expect(session.offers().map(x => x.step)).toEqual(['Custom guard']);
  await session.dispose();
});

it('records callback arguments without losing the return value', () => {
  const square = callback((n: number) => n * n);
  expectTypeOf(square).returns.toEqualTypeOf<number>();
  expect(square(3)).toBe(9);
  expect(square.calls).toEqual([[3]]);
  square.clear();
  expect(square.calls).toEqual([]);
});

it('offers only the first summary subtree in a collapsed details element', async () => {
  const scenario = defineComponent({
    render: () => (
      <details>
        <summary>
          <span>Open</span>
        </summary>
        <summary>Other</summary>
        <button>Inner</button>
      </details>
    ),
    actions: ({ click, screen }) => ({
      open: click(screen.getByText('Open')),
      other: click(screen.getByText('Other')),
      inner: click(screen.getByText('Inner'))
    }),
    properties: { ok: () => true }
  });
  const session = await scenario.open();
  try {
    expect(session.offers().map(o => o.step)).toEqual(['open']);
    await session.step('open');
    expect(session.offers().map(o => o.step)).toContain('inner');
  } finally {
    await session.dispose();
  }
});

it('replays a press through the active element in jsdom', async () => {
  const keys: string[] = [];
  const scenario = defineComponent({
    render: () => <input onKeyDown={event => keys.push(event.key)} />,
    actions: ({ root, press }) => ({
      focus: () => root.querySelector('input')!.focus(),
      dismiss: press('Escape')
    }),
    properties: { ok: () => true }
  });
  await scenario.replay(['focus', 'dismiss']);
  expect(keys).toEqual(['Escape']);
});
