// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { useState } from 'preact/hooks';
import { clock, defineComponent } from 'preact-bombadil';

it('lets user-event and Preact settle without advancing application timers', async () => {
  const real = window.setTimeout;
  function Toast() {
    const [status, setStatus] = useState('idle');
    return (
      <button
        onClick={() => {
          setStatus('shown');
          window.setTimeout(() => setStatus('expired'), 4000);
        }}
      >
        {status}
      </button>
    );
  }
  const scenario = defineComponent({
    props: scope => ({ time: clock(scope, { install: true }) }),
    render: () => <Toast />,
    actions: ({ root, click, props, user }) => ({
      show: click(root.querySelector('button')),
      escape: () => user.keyboard('{Escape}'),
      expire: () => props.time.advance(4000)
    }),
    properties: {
      host: ({ props }) =>
        window.Date.now() === props.time.now && Date.now() === props.time.now,
      status: ({ root, props }) =>
        root.textContent ===
        (props.time.now === 4000 ? 'expired' : props.time.pending ? 'shown' : 'idle')
    }
  });
  await scenario.replay(['show', 'escape', 'expire']);
  expect(window.setTimeout).toBe(real);
});
