import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { within } from '@testing-library/dom';
import { userEvent, type UserEvent } from '@testing-library/user-event';
import {
  defineScenario,
  type Action,
  type Interaction,
  type Json,
  type Rules,
  type Scenario,
  type Scope
} from '@preact-bombadil/core';

export {
  check,
  choose,
  confirm,
  minimize,
  requests,
  Violation,
  type Step
} from '@preact-bombadil/core';

export interface Fixture<P extends object> {
  readonly root: HTMLDivElement;
  readonly screen: ReturnType<typeof within>;
  readonly props: Readonly<P>;
  readonly user: UserEvent;
  readonly mounted: boolean;
  setProps(patch: Partial<P>): void;
  unmount(): void;
  remount(): void;
  click(target: Element | null): Interaction | false;
  clickEach<V extends Json>(ids: readonly V[], find: (id: V) => Element | null): Action;
}

export interface ComponentDefinition<P extends object> extends Rules<Fixture<P>> {
  props?: (scope: Scope) => P;
  render: (props: Readonly<P>) => ComponentChildren;
}

/** One isolated Preact root, props object and user session per attempt. */
export function defineComponent<P extends object = {}>({
  props: initialProps,
  render: view,
  settle,
  ...rules
}: ComponentDefinition<P>): Scenario {
  return defineScenario<Fixture<P>>({
    ...rules,
    environment: 'jsdom',
    perform: act,
    settle:
      settle &&
      (fixture =>
        act(async () => {
          await settle(fixture);
        })),
    async setup(scope) {
      let props = initialProps ? initialProps(scope) : ({} as P);
      const root = document.createElement('div');
      document.body.appendChild(root);
      scope.onCleanup(() => root.remove());
      const user = userEvent.setup({ document });
      const screen = within(root);
      let mounted = false;
      function mount() {
        mounted = true;
        render(view(props), root);
      }
      function unmount() {
        if (!mounted) return;
        mounted = false;
        render(null, root);
      }
      function click(target: Element | null): Interaction | false {
        if (!target || target.matches(':disabled')) return false;
        return { target, run: () => user.click(target) };
      }
      scope.onCleanup(() => act(unmount));
      await act(mount);
      return {
        root,
        screen,
        user,
        unmount,
        click,
        get mounted() {
          return mounted;
        },
        get props() {
          return props;
        },
        setProps(patch) {
          props = { ...props, ...patch };
          if (mounted) mount();
        },
        remount() {
          unmount();
          mount();
        },
        clickEach(ids, find) {
          return ids.flatMap(input => {
            const action = click(find(input));
            return action ? [{ input, ...action }] : [];
          });
        }
      };
    }
  });
}

/** A callback whose arguments are available to properties in browsers and Vitest. */
export function callback<Args extends unknown[] = []>(handler?: (...args: Args) => void) {
  const calls: Args[] = [];
  return Object.assign(
    (...args: Args) => {
      calls.push(args);
      handler?.(...args);
    },
    {
      calls: calls as readonly (readonly [...Args])[],
      clear: () => {
        calls.length = 0;
      }
    }
  );
}
