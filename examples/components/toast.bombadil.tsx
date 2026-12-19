import { useEffect, useState } from 'preact/hooks';
import { choose, clock, defineComponent } from 'preact-bombadil';

// Application code uses global timers. Replacing a toast restarts its lifetime.
function Toast({ message }: { message: string }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    setVisible(true);
    const id = setTimeout(() => setVisible(false), 4000);
    return () => clearTimeout(id);
  }, [message]);
  return visible ? <div role="status">{message}</div> : null;
}

export default defineComponent({
  props(scope) {
    const time = clock(scope, { install: true });
    return { time, message: 'Saved', expires: time.now + 4000 };
  },
  render: ({ message }) => <Toast message={message} />,
  actions: ({ props, setProps }) => ({
    replace: () =>
      setProps({
        message: props.message === 'Saved' ? 'Updated' : 'Saved',
        expires: props.time.now + 4000
      }),
    advance: choose([1, 3999, 4000], ms => props.time.advance(ms))
  }),
  properties: {
    visibleUntilExpiry: ({ props, root }) => {
      const expected = props.time.now < props.expires ? props.message : null;
      const actual = root.querySelector('[role=status]')?.textContent ?? null;
      return (
        actual === expected ||
        `At ${props.time.now}ms expected ${expected}, saw ${actual}`
      );
    }
  }
});
