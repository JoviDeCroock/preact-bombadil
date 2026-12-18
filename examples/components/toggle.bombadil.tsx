import { createModel, signal } from '@preact/signals';
import { autoModel } from '@preact-bombadil/signals';
import { defineModelView } from 'preact-bombadil';

const Toggle = createModel(() => {
  const on = signal(false);
  return {
    on,
    toggle() {
      on.value = !on.value;
    }
  };
});
export const toggleModel = autoModel({ create: () => new Toggle() });

function Label({
  on,
  tracked
}: {
  on: InstanceType<typeof Toggle>['on'];
  tracked: boolean;
}) {
  const active = tracked ? on.value : on.peek();
  return <output>{active ? 'On' : 'Off'}</output>;
}

export function toggleView(tracked: boolean) {
  return defineModelView(toggleModel, {
    render: model => (
      <>
        <button onClick={model.toggle}>Toggle</button>
        <Label on={model.on} tracked={tracked} />
      </>
    ),
    actions: ({ screen, click }) => ({
      press: click(screen.getByRole('button', { name: 'Toggle' }))
    }),
    project: root => root.querySelector('output')!.textContent
  });
}

export default toggleView(true);
