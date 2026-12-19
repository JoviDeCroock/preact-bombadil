---
name: preact-bombadil-views
description: Use when testing Preact components with preact-bombadil, especially stale Signals UI, missing subscriptions, model-view consistency, disconnected handlers, paired controls, timers, dialogs, popovers, or interactions that leave the DOM out of sync.
---

# Catch stale Preact output

Find the component, its actual store and the transition that should change the UI. Read nearby tests, scripts and installed types. Use the consumer's package manager and Preact JSX configuration. Check for `preact-bombadil`, Vitest, jsdom and the local `@preact-bombadil/cli` for shell runs. Model-backed tests also need `@preact-bombadil/signals` and the app's Signals integration. Follow project setup for missing packages. Check local exports and CLI help before using newer helpers. Avoid fetching an unrelated binary.

## Choose the comparison

- Use `defineModelView` when the output is a deterministic function of the current model. It keeps one tree mounted, renders a second detached tree with the **same model** after setup and each action, compares them, then unmounts the reference. Both trees run lifecycle hooks. Do not double-mount a view that mutates or disposes its model, fetches data, uses portals or depends on layout.
- For mixed UI, project just the model-owned field. Use the supplied root for both trees. A global screen query can read the live tree twice and hide a defect. The default compares structure, attributes, text and live form state. Stable primitive projections avoid generated IDs and local UI state.
- For local state, asynchronous effects or unsafe double mounting, use `defineComponent` from `preact-bombadil` with `props: scope => ({ ... })`, `render`, `actions` and named `properties`. Compare output to an independent expectation. Control pending work with explicit resolve/reject actions instead of sleeps. A fresh render can be equally wrong. Add a business assertion when testing correctness beyond reactivity.

## Reproduce a dropped subscription

This deliberately broken `toggle.bombadil.tsx` should fail after one press. Substitute the app's actual component and a new isolated model per attempt. Fake external effects before exercising UI.

```tsx
/** @jsxImportSource preact */
import { signal } from '@preact/signals';
import { autoModel } from '@preact-bombadil/signals';
import { defineModelView } from 'preact-bombadil';

const model = autoModel({
  create() {
    const on = signal(false);
    return {
      on,
      toggle() {
        on.value = !on.value;
      }
    };
  }
});

export default defineModelView(model, {
  render: m => (
    <>
      <button onClick={m.toggle}>Toggle</button>
      <output>{m.on.peek() ? 'On' : 'Off'}</output>
    </>
  ),
  actions: ({ screen, click }) => ({
    press: click(screen.getByRole('button', { name: 'Toggle' }))
  }),
  project: root => root.querySelector('output')!.textContent
});
```

Omitting `actions` drives the model scenario's commands. Supplying it **replaces** them with UI actions and retains model properties. Use `click(screen.queryByRole(...))` for optional controls and `getByRole` for required ones.

```sh
pnpm exec preact-bombadil check toggle.bombadil.tsx --dom --seed 12 --runs 2 --steps 4 --require-action press
```

Expect exit 2 with `matchesFreshRender`, mounted “Off”, fresh “On” and `['press']`. Reading `m.on.value` during render fixes the example. For a requested fix, verify the failing test before the edit and rerun it afterwards, expecting exit 0 and coverage of `press`. Use `preact-bombadil-regressions` to keep confirmed failures. Exit 1 indicates a setup, execution or coverage issue.

Without the CLI, run `await scenario.replay(['press'])` in a jsdom Vitest test. For trusted clicks use `pnpm exec preact-bombadil explore toggle.bombadil.tsx --time-limit 10s --require-action press` with Chrome. Use `click` or `clickEach` to supply native click targets. Untargeted commands run in page code.

## Check asynchronous UI

- In a `defineComponent` fixture, install `fakeFetch(scope)` in `props` before mounting. Expose `respond: props.net.respond(() => Response.json(data))` and a failing response as separate actions. Start a request without waiting for the future response action. Keep the model and fake independent per attempt.
- Use `whenSettled(ctx => ctx.props.net, check)` for assertions that require an empty queue. Keep assertions about loading or hidden data unconditional. Inspect property coverage, including `afterAction`. A property checked only at setup can miss the whole interaction.
- In Chrome, `defineComponent` exposes `press('Escape')` for native dialog dismissal. Scripted `user.keyboard` may skip default browser behavior. Chrome checks wait one frame after settling for deferred Signals effects. For a longer animation wait for an explicit completion signal in `settle`.
- For a toast that uses global timers, import `clock` from `preact-bombadil` and use `props: scope => ({ time: clock(scope, { install: true }) })`. Offer `expire: props.time.pending > 0 && (() => props.time.advance(4000))` as a separate action. Verify the toast is visible before expiry and gone afterwards. Keep animation frames on host time. Avoid mixing this with Vitest fake timers or parallel fixtures.

## Decide whether to simulate a dialog or popover

When the behavior under test is component state, import `installDomShims` from `preact-bombadil` and call it in `props(scope)` before rendering. For example, `props(scope) { installDomShims(scope, { popover: false }); return {}; }` enables only missing dialog methods in jsdom. Omit the options for both families. Run shimmed fixtures sequentially. A family is installed only when all three of its methods are absent. A partial polyfill may still leave gaps. Chrome keeps its native methods. Use `panel.matches(':popover-open')` with the standalone selector for manual popovers.

For native dismissal, focus, user activation or repeated Escape, run `explore` in Chrome. The shims do not reproduce those browser rules. A separate `browserCloses: dialog?.open && (() => dialog.close())` action can check how the component reacts to a close event. Keep that claim separate from the trusted key sequence. Preserve `replay/report.json` when the CLI confirms a Chrome-only trace. If jsdom simply diverges and the CLI reports an unconfirmed finding, retain the original `report.json` and state that limitation.

## Check that the button does something

`--require-action` checks coverage on passing searches. A disconnected handler can still leave both renders showing “Off”. To test the handler against the intended command, replace `actions` with `controls: { toggle: 'Toggle' }`. Each click is compared with `toggle()` on a second independent model by `matchesModelCommand`. Create fresh models and inject separate fakes. Use `--require-action toggle` and replay `toggle` in this variant.

For the original `press` example, in a separate jsdom test with an isolated document, assert the result of the first press independently while the live tree is mounted.

```ts
// @vitest-environment jsdom
import { expect, test } from 'vitest';
import scenario from './toggle.bombadil.js';

test('one press turns the toggle on', async () => {
  const session = await scenario.open();
  try {
    await session.step('press');
    expect(document.querySelector('output')?.textContent).toBe('On');
  } finally {
    await session.dispose();
  }
});
```

Report which environment ran, the differing output, the steps and any unverified behavior.
