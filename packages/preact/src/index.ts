import { interaction, classifyHostError } from './act.js';
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { within } from '@testing-library/dom';
import { userEvent, type UserEvent } from '@testing-library/user-event';
import {
  defineScenario,
  hasInstalledClock,
  type Awaitable,
  type Variant,
  type ActionMap,
  type StepsFor,
  type Interaction,
  type Json,
  type Rules,
  type Scenario,
  type Scope
} from '@preact-bombadil/core';

export { installDomShims, type DomShimOptions } from './shims.js';
export { defineModelView, type ViewOptions } from './view.js';
export type { Controls } from './controls.js';

export {
  catalog,
  type CatalogOptions,
  check,
  choose,
  when,
  whenSettled,
  type Property,
  type PropertyCoverage,
  confirm,
  minimize,
  requests,
  fakeFetch,
  type FetchCall,
  type FetchOptions,
  type FetchRequest,
  clock,
  type ClockOptions,
  Violation,
  ScenarioError,
  InvalidStep,
  Unconfirmed,
  type CheckOptions,
  type Scope,
  type Step
} from '@preact-bombadil/core';

// Keys with browser default behavior that do not synthesize a click.
const keys = {
  Escape: 27,
  Tab: 9,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Home: 36,
  End: 35
} as const;

// Workers' HTMLRewriter can change Element.remove() to return this, while
// HTMLSelectElement.remove(index?) still returns void. Restore that one target.
type FixtureUser = HTMLSelectElement extends Element
  ? UserEvent
  : UserEvent & {
      readonly [K in keyof UserEvent]: Parameters<UserEvent[K]> extends [
        Element,
        ...infer Rest
      ]
        ? (element: HTMLSelectElement, ...args: Rest) => ReturnType<UserEvent[K]>
        : UserEvent[K];
    };

export interface Fixture<P extends object> {
  readonly root: HTMLDivElement;
  readonly screen: ReturnType<typeof within>;
  readonly props: Readonly<P>;
  readonly user: FixtureUser;
  readonly mounted: boolean;
  setProps(patch: Partial<P>): void;
  unmount(): void;
  remount(): void;
  press(key: keyof typeof keys): Interaction;
  click(target: Element | HTMLSelectElement | null): Interaction | false;
  clickEach<const V extends Json>(
    ids: readonly V[],
    find: (id: V) => Element | HTMLSelectElement | null
  ): readonly Variant<V>[];
}

export interface ComponentDefinition<
  P extends object,
  A extends ActionMap = ActionMap
> extends Rules<Fixture<P>, A> {
  props?: (scope: Scope) => Awaitable<P>;
  render: (props: Readonly<P>) => ComponentChildren;
}

/** One isolated Preact root, props object and user session per attempt. */
export function defineComponent<P extends object = {}, A extends ActionMap = ActionMap>({
  props: initialProps,
  render: view,
  settle,
  ...rules
}: ComponentDefinition<P, A>): Scenario<StepsFor<A>> {
  return defineScenario<Fixture<P>, A>({
    ...rules,
    environment: 'jsdom',
    perform: interaction,
    // Effects can start new promise chains when act flushes a render, including
    // the very first mount. Flush their updates before reading any property.
    settle: (fixture, step) => settle?.(fixture, step),
    async setup(scope) {
      let props: P = initialProps ? await initialProps(scope) : ({} as P);
      const root = document.createElement('div');
      document.body.appendChild(root);
      scope.onCleanup(() => root.remove());
      // user-event waits on setTimeout(0) by default. Its own input delays
      // must not require a separate advance action or fire application timers.
      const user = userEvent.setup({
        document,
        ...(hasInstalledClock() && { delay: null })
      });
      const screen = within(document.body);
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
        if (
          !target ||
          !target.isConnected ||
          target.closest('[inert], [hidden], button:disabled') ||
          target.matches(':disabled, input[type="hidden"]')
        )
          return false;
        const style = getComputedStyle(target);
        if (style.visibility !== 'visible' || style.pointerEvents === 'none')
          return false;
        for (let node: Element | null = target; node; node = node.parentElement) {
          if (
            node.localName === 'details' &&
            !node.hasAttribute('open') &&
            node !== target &&
            !node.querySelector(':scope > summary')?.contains(target)
          )
            return false;
          if (getComputedStyle(node).display === 'none') return false;
        }
        return { target, run: () => user.click(target) };
      }
      scope.onCleanup(() => act(unmount));
      try {
        await act(mount);
      } catch (error) {
        throw classifyHostError(error);
      }
      return {
        root,
        screen,
        user,
        unmount,
        click,
        press(key) {
          if (!Object.hasOwn(keys, key)) throw new Error('Unsupported key: ' + key);
          return { target: keys[key], run: () => user.keyboard('{' + key + '}') };
        },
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

export interface Callback<Args extends unknown[], Result> {
  (...args: Args): Result;
  readonly calls: readonly (readonly [...Args])[];
  clear(): void;
}

/** A callback whose arguments are available to properties in browsers and Vitest. */
export function callback<Args extends unknown[] = []>(): Callback<Args, void>;
export function callback<Args extends unknown[], Result = void>(
  handler: (...args: Args) => Result
): Callback<Args, Result>;
export function callback<Args extends unknown[] = [], Result = void>(
  handler?: (...args: Args) => Result
) {
  const calls: Args[] = [];
  return Object.assign(
    (...args: Args) => {
      calls.push(args);
      return handler?.(...args);
    },
    {
      calls: calls as readonly (readonly [...Args])[],
      clear: () => {
        calls.length = 0;
      }
    }
  );
}
