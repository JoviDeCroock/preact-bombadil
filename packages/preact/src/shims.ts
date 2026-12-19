import { afterMicrotasks, type Scope } from '@preact-bombadil/core';

export interface DomShimOptions {
  dialog?: boolean;
  popover?: boolean;
}

let owner: Scope | undefined;

/** Opt into basic dialog and popover state in jsdom. Real browsers keep their own APIs. */
export function installDomShims(scope: Scope, options: DomShimOptions = {}) {
  if (typeof window === 'undefined' || !/jsdom/i.test(window.navigator.userAgent)) return;
  if (owner && owner !== scope)
    throw new Error(
      'Another fixture owns the jsdom shims. Run these scenarios sequentially.'
    );
  const dialog = window.HTMLDialogElement?.prototype;
  const html = window.HTMLElement.prototype;
  const dialogs =
    options.dialog !== false &&
    dialog &&
    !dialog.showModal &&
    !dialog.close &&
    !dialog.show;
  const popovers =
    options.popover !== false &&
    !html.showPopover &&
    !html.hidePopover &&
    !html.togglePopover;
  if (!dialogs && !popovers) return;

  const restore: Array<() => void> = [];
  let active = true;
  function patch(target: object, key: string, value: unknown) {
    const previous = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restore.push(() => {
      if (Reflect.get(target, key) !== value) return;
      if (previous) Object.defineProperty(target, key, previous);
      else Reflect.deleteProperty(target, key);
    });
  }
  function dispose() {
    active = false;
    while (restore.length) restore.pop()!();
    owner = undefined;
  }
  function later(fn: () => void) {
    void afterMicrotasks().then(() => {
      if (active) fn();
    });
  }

  try {
    if (dialogs) {
      const modal = new WeakSet<HTMLDialogElement>();
      const values = new WeakMap<HTMLDialogElement, string>();
      if (!('returnValue' in dialog)) {
        Object.defineProperty(dialog, 'returnValue', {
          configurable: true,
          get(this: HTMLDialogElement) {
            return values.get(this) ?? '';
          },
          set(this: HTMLDialogElement, value: string) {
            values.set(this, String(value));
          }
        });
        restore.push(() => {
          Reflect.deleteProperty(dialog, 'returnValue');
        });
      }
      function show(node: HTMLDialogElement, asModal: boolean) {
        if ((asModal && !node.isConnected) || (node.open && modal.has(node) !== asModal))
          throw new DOMException('Cannot open this dialog', 'InvalidStateError');
        if (asModal) modal.add(node);
        else modal.delete(node);
        node.open = true;
      }
      patch(dialog, 'show', function (this: HTMLDialogElement) {
        show(this, false);
      });
      patch(dialog, 'showModal', function (this: HTMLDialogElement) {
        show(this, true);
      });
      patch(dialog, 'close', function (this: HTMLDialogElement, value?: string) {
        if (!this.open) return;
        this.open = false;
        modal.delete(this);
        if (value !== undefined) this.returnValue = value;
        later(() => this.dispatchEvent(new Event('close')));
      });
    }
    if (popovers) {
      // jsdom's stylesheet hides [popover] even when its :popover-open parser
      // accepts the selector. A temporary attribute models visibility for queries.
      const marker = 'data-preact-bombadil-popover-open';
      const selector = '[' + marker + ']';
      const style = document.createElement('style');
      style.textContent = '[popover]' + selector + ' { display: block; }';
      document.head.appendChild(style);
      const shown = new Set<HTMLElement>();
      restore.push(() => {
        style.remove();
        for (const node of shown) node.removeAttribute(marker);
        shown.clear();
      });
      // Only translate the standalone pseudo-class. Never rewrite a CSS string
      // or attribute value in an unrelated selector.
      function support(target: object, key: string) {
        const original = Reflect.get(target, key);
        patch(target, key, function (this: Element, query: string) {
          return original.call(this, query === ':popover-open' ? selector : query);
        });
      }
      support(Element.prototype, 'matches');
      support(Element.prototype, 'closest');
      for (const prototype of [
        Document.prototype,
        DocumentFragment.prototype,
        Element.prototype
      ]) {
        support(prototype, 'querySelector');
        support(prototype, 'querySelectorAll');
      }
      const pending = new WeakMap<HTMLElement, boolean>();
      function event(name: string, from: boolean, to: boolean) {
        return Object.assign(
          new Event(name, { cancelable: name === 'beforetoggle' && to }),
          {
            oldState: from ? 'open' : 'closed',
            newState: to ? 'open' : 'closed'
          }
        );
      }
      function toggle(node: HTMLElement, open: boolean) {
        if (!node.hasAttribute('popover'))
          throw new DOMException('Expected a popover attribute', 'NotSupportedError');
        if (!node.isConnected)
          throw new DOMException('Popover is disconnected', 'InvalidStateError');
        const wasOpen = shown.has(node);
        if (open === wasOpen || !node.dispatchEvent(event('beforetoggle', wasOpen, open)))
          return wasOpen;
        if (open) shown.add(node);
        else shown.delete(node);
        node.toggleAttribute(marker, open);
        if (!pending.has(node)) {
          pending.set(node, wasOpen);
          later(() => {
            pending.delete(node);
            node.dispatchEvent(event('toggle', wasOpen, shown.has(node)));
          });
        }
        return open;
      }
      patch(html, 'showPopover', function (this: HTMLElement) {
        toggle(this, true);
      });
      patch(html, 'hidePopover', function (this: HTMLElement) {
        toggle(this, false);
      });
      patch(
        html,
        'togglePopover',
        function (this: HTMLElement, arg?: boolean | { force?: boolean }) {
          return toggle(
            this,
            (typeof arg === 'boolean' ? arg : arg?.force) ?? !shown.has(this)
          );
        }
      );
    }
    owner = scope;
    scope.onCleanup(dispose);
  } catch (error) {
    dispose();
    throw error;
  }
}
