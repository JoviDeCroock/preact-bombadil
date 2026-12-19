// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { clock, defineComponent, installDomShims } from 'preact-bombadil';

it('queues one close event, supports return values and restores the dialog prototype', async () => {
  const prior = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
  const close: string[] = [];
  const scenario = defineComponent({
    props(scope) {
      installDomShims(scope, { popover: false });
      return { time: clock(scope, { install: true }) };
    },
    render: () => (
      <dialog onClose={event => close.push(event.currentTarget.returnValue)}>
        Panel
      </dialog>
    ),
    actions: ({ root }) => {
      const dialog = root.querySelector('dialog')!;
      return {
        show: () => dialog.showModal(),
        accept: () => {
          dialog.close('yes');
          dialog.close('duplicate');
          expect(dialog.open).toBe(false);
          expect(close).toHaveLength(0);
        }
      };
    },
    properties: {
      closedOnce: ({ root }) => {
        const node = root.querySelector('dialog')!;
        return node.returnValue === '' || (!node.open && close.join(',') === 'yes');
      }
    }
  });
  await scenario.replay(['show', 'accept']);
  expect(close).toEqual(['yes']);
  expect(Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype)).toEqual(prior);
});

it('supports manual popovers, visibility, cancellation and scoped open-state queries', async () => {
  const matches = Element.prototype.matches;
  const query = document.querySelector;
  const styles = document.head.innerHTML;
  const events: string[] = [];
  const scenario = defineComponent({
    props(scope) {
      installDomShims(scope, { dialog: false });
      return {};
    },
    render: () => (
      <div popover="manual">
        <button>Pick</button>
      </div>
    ),
    actions: ({ root, click, screen }) => {
      const panel = root.querySelector<HTMLElement>('[popover]')!;
      const shown = panel.matches(':popover-open');
      return {
        cancel: () => {
          panel.addEventListener('beforetoggle', e => e.preventDefault(), { once: true });
          expect(panel.togglePopover(true)).toBe(false);
        },
        open: () => {
          panel.addEventListener('toggle', e => events.push((e as ToggleEvent).newState));
          panel.showPopover();
          panel.showPopover();
        },
        pick: click(screen.queryByRole('button', { name: 'Pick' })),
        hide: () => panel.hidePopover(),
        toggle: () => panel.togglePopover(),
        close: () => panel.togglePopover({ force: false }),
        isOpen: shown && (() => {})
      };
    },
    properties: {
      visible: ({ root, screen }) => {
        const panel = root.querySelector<HTMLElement>('[popover]')!;
        const shown = panel.matches(':popover-open');
        return (
          shown === !!screen.queryByRole('button', { name: 'Pick' }) &&
          shown === (root.querySelector(':popover-open') === panel) &&
          shown === (document.querySelectorAll(':popover-open').length === 1) &&
          !panel.matches('[title=":popover-open"]')
        );
      }
    }
  });
  await scenario.replay([
    'cancel',
    'open',
    'isOpen',
    'pick',
    'hide',
    'toggle',
    'isOpen',
    'close'
  ]);
  expect(events).toEqual(['open', 'closed', 'open', 'closed']);
  expect(Element.prototype.matches).toBe(matches);
  expect(document.querySelector).toBe(query);
  expect(document.head.innerHTML).toBe(styles);
});

it('leaves existing polyfills untouched and reverts remaining patches after failed setup', async () => {
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover');
  const dialog = HTMLDialogElement.prototype.showModal;
  const stub = () => {};
  Object.defineProperty(HTMLElement.prototype, 'showPopover', {
    configurable: true,
    value: stub
  });
  try {
    const scenario = defineComponent({
      props(scope) {
        installDomShims(scope);
        expect(HTMLElement.prototype.showPopover).toBe(stub);
        expect(HTMLDialogElement.prototype.showModal).toBeTypeOf('function');
        throw new Error('incomplete setup');
      },
      render: () => null,
      actions: () => ({}),
      properties: { valid: () => true }
    });
    await expect(scenario.open()).rejects.toThrow('incomplete setup');
    expect(HTMLDialogElement.prototype.showModal).toBe(dialog);
    expect(HTMLElement.prototype.showPopover).toBe(stub);
  } finally {
    if (previous) Object.defineProperty(HTMLElement.prototype, 'showPopover', previous);
    else Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
  }
});

it('restores selectors and removes open markers when an assertion fails', async () => {
  const matches = Element.prototype.matches;
  const panel = document.createElement('div');
  panel.setAttribute('popover', 'manual');
  document.body.appendChild(panel);
  const scenario = defineComponent({
    props(scope) {
      installDomShims(scope);
      return {};
    },
    render: () => null,
    actions: () => ({ open: () => panel.showPopover() }),
    properties: { closed: () => !panel.matches(':popover-open') }
  });
  try {
    await expect(scenario.replay(['open'])).rejects.toMatchObject({ property: 'closed' });
    expect(Element.prototype.matches).toBe(matches);
    expect(panel.getAttributeNames()).toEqual(['popover']);
  } finally {
    panel.remove();
  }
});
