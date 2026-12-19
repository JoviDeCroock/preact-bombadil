# From a Signals model to a UI regression

## Discover model actions

If every method on a toggle model takes zero arguments, a complete Node scenario fits in one line after imports.

```ts
export default autoModel({ create: () => new Toggle() });
```

`autoModel` comes from `@preact-bombadil/signals`. It finds own, enumerable, top-level function properties and calls them with the model as `this`. Check the list for side effects before exercising a real store. Fake external services, create fresh signals per attempt and disable unwanted commands with `inputs: { persist: false }`. The adapter owns the returned model until cleanup.

A [cart](../examples/models/auto-cart.bombadil.ts) also has a method with a parameter and a business rule.

```ts
import { autoModel } from '@preact-bombadil/signals';
import { Cart } from './cart.js';

export default autoModel({
  create: () => new Cart(),
  inputs: { updatePrice: [[0], [125], [300]] },
  when: { remove: cart => cart.quantity.peek() > 0 },
  properties: {
    totalMatches: cart => cart.total.peek() === cart.quantity.peek() * cart.price.peek()
  }
});
```

Each input is a tuple of arguments. The trace records `['updatePrice', [125]]`. TypeScript requires domains or an explicit exclusion for methods with required parameters. Run the type checker. A transpile-only runner cannot recover the original arity after `createModel` wraps a function. Review optional and rest parameters too. Use [defineModel](../examples/models/cart.bombadil.ts) when you need an explicit allowlist, nested methods or a domain that changes with state.

For JavaScript or transpile-only suites, set `explicitInputs: true` to require a decision for every discovered method. Use `inputs: { refresh: [[]], remove: [['item-1']], save: false }` to allow a zero-argument call, supply an ID and disable persistence. An unwrapped method with positive arity already fails enumeration if its domain is missing.

By default, the runner awaits each method. If a method awaits a fake API controlled by another action, use `background: ['refresh']`. The next action can then answer the request. A rejection observed by a later check fails `signalsHealthy`. Keep the fake and any response methods local to the fixture. The [request guide](scenarios.md#explore-request-order-without-timers) covers manual commands and stable response inputs.

`signalsHealthy` reads signals with `peek()` at setup and after each settled action. It follows enumerable data fields, including nested objects and arrays, skips getters and handles cycles. A throwing computed or non-finite numeric signal value produces a diagnostic with the path. Set `allowNonFinite: true` for intentional sentinels. An empty signal surface fails this check. `noActionErrors` catches exceptions from commands. Neither check can infer the correct cart total. Add a property for that.

```sh
pnpm bombadil check examples/models/auto-cart.bombadil.ts --seed 12 --require-action updatePrice
```

## Keep the live tree mounted

In Chrome, a signal can update a DOM attribute in a microtask while `useSignalEffect` waits for the next animation frame. A button can briefly have `aria-expanded="true"` before its effect calls `showPopover()`. Component exploration and Chrome replay wait one frame after `settle` on mount and after every action before checking properties. You can compare the attribute with `:popover-open` without adding a frame wait to the scenario.

The runner waits one frame. If your application deliberately chains frames or transitions, use a [settle hook](scenarios.md#drive-a-component) that waits for the specific completion signal. Node model checks and jsdom replay keep their existing scheduling.

Pass any `autoModel` or `defineModel` scenario to `defineModelView`. With no `actions` override, the model commands remain available. Model properties still run. The adapter compares the mounted DOM with a fresh render on **the same model** at setup and after each action. If an update missed a subscription, only the fresh render sees the new value.

```tsx
import { defineModelView } from 'preact-bombadil';
import cart from '../models/auto-cart.bombadil.js';

export default defineModelView(cart, {
  render: model => <output>{model.total.value}</output>
});
```

The default comparison checks DOM structure, attributes, text and live input, textarea and option state. Return a string, number, boolean or null from `project(root)` to narrow the comparison. Query inside the supplied root. It is the reference container for one read and the live container for the other. Avoid global selectors.

The [toggle example](../examples/components/toggle.bombadil.tsx) supplies `actions` to replace model commands with a click. A child label that reads `on.peek()` looks correct at mount. Pressing Toggle leaves the old label visible. The new reference renders “On”. Try it with jsdom or replace `check` and `--dom` with `explore` for Chrome.

```sh
pnpm bombadil check examples/components/toggle-bug.bombadil.tsx --dom --save
pnpm exec vitest run examples/components/toggle-bug.regression.test.ts
```

Expect exit 2, `matchesFreshRender` and one step, `press`. The saved test fails until you change `toggleView(false)` to `toggleView(true)` in the [deliberate bug](../examples/components/toggle-bug.bombadil.tsx). Rerun the same test. The regression depends on the scenario module. See [running and debugging](running.md) for confirmation and collision handling.

## When to write the assertion yourself

A fresh render costs another mount and unmount per observation. Both trees run lifecycle hooks. The reference is detached. Use deterministic views with no mount-time model writes or ownership of shared resources. For portals, layout-dependent output, async work or state that depends on interaction history, use [defineComponent](scenarios.md) with an independent expectation. Even identical renders can show the same wrong answer, or a button can do nothing. Add a named property when those are the behaviors you care about.
