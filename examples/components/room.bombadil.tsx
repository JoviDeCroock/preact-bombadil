import { createModel, effect, signal, useModel, type Signal } from '@preact/signals';
import { callback, choose, defineComponent } from 'preact-bombadil';

interface Props {
  room: Signal<string>;
  join: (name: string) => void;
  leave: (name: string) => void;
}

const Membership = createModel(({ room, join, leave }: Props) => {
  effect(() => {
    const current = room.value;
    join(current);
    return () => leave(current);
  });
  return { room };
});

function Room(props: Props) {
  const membership = useModel(() => new Membership(props));
  return <output>{membership.room}</output>;
}

export default defineComponent({
  props: scope => {
    const active = new Set<string>();
    const join = callback((name: string) => {
      if (active.has(name)) throw Error(`Already joined ${name}`);
      active.add(name);
    });
    const leave = callback((name: string) => {
      if (!active.delete(name)) throw Error(`Never joined ${name}`);
    });
    // The adapter unmounts the component before running props cleanups.
    scope.onCleanup(() => {
      if (active.size) throw Error(`Still joined to ${[...active].join(', ')}`);
    });
    return { room: signal('lobby'), join, leave, active };
  },
  render: props => <Room {...props} />,
  actions: ({ props, mounted, unmount, remount }) => ({
    switchRoom: choose(['lobby', 'help', 'chat'], room => (props.room.value = room)),
    hide: mounted && unmount,
    show: !mounted && remount
  }),
  properties: {
    oneMembershipPerView({ props, mounted }) {
      return (
        (props.active.size === Number(mounted) &&
          (!mounted || props.active.has(props.room.value))) ||
        `Expected ${mounted ? props.room.value : 'no room'}, joined ${[...props.active].join(', ')}`
      );
    },
    showsCurrentRoom({ props, mounted, screen }) {
      const shown = screen.queryByRole('status');
      return mounted ? shown?.textContent === props.room.value : shown === null;
    }
  }
});
