# preact-bombadil

Test the Preact components and Signals models you write. Describe the actions a user or parent can take and the properties that should hold after every step. When exploration finds a bug, keep the short interaction as a Vitest regression.

Consider a quantity picker with a disabled Add button at the limit. What happens when a parent **lowers the limit after the user clicks Add**? The explorer can find that interaction and generate a test like this one.

```ts
// @vitest-environment jsdom
import { test } from 'vitest';
import scenario from './quantity.bombadil.js';

test('quantity · withinLimit', async () => {
  await scenario.replay(['add', ['setLimit', 0]], { property: 'withinLimit' });
});
```

The test imports your scenario and checks the same properties. It runs with Vitest and jsdom, without Chrome, a server, Bombadil or a saved browser trace.

## Find a missing Signals subscription

Pass a fresh store to `autoModel` to discover commands and check that exposed signals stay readable and finite. Pass the same scenario to `defineModelView` to compare a live component with a fresh render after every action.

```tsx
import { autoModel } from '@preact-bombadil/signals';
import { defineModelView } from 'preact-bombadil';
import { Toggle, Label } from './toggle.js';

const model = autoModel({ create: () => new Toggle() });
export default defineModelView(model, {
  render: model => <Label on={model.on} />
});
```

In the [runnable example](examples/components/toggle.bombadil.tsx), a single click reveals a label stuck on “Off” while the fresh render says “On”. See the [walkthrough](docs/automatic.md) for typed inputs, UI actions, comparison limits and how to save a regression with `--save`.

## Catch a disconnected button

A button can leave the model and label equally unchanged. Map accessible button names to commands with `controls: { add: 'Add', remove: 'Remove' }`. The runner checks which controls should be available, clicks one, and compares its result with the intended command on an independent model.

Try the [stepper](examples/components/stepper.bombadil.tsx) after building the workspace. The first command finds all three observed states and seven transitions. The second saves a one-click regression for a missing handler.

```sh
pnpm bombadil catalog examples/components/stepper.bombadil.tsx --dom
pnpm bombadil catalog examples/components/stepper-bug.bombadil.tsx --dom --save
```

See [testing controls and exploring states](docs/controls.md) for guarded commands, input tuples, shortest replays and search limits.

## Try it locally

Use Node 22.12+ on the 22.x line or Node 24, and pnpm 11.3.0. To test workspace builds in another app, see [local installation](docs/local-install.md).

```sh
pnpm install --frozen-lockfile
pnpm verify
```

Run a repeatable check of a [cart model](examples/models/cart.bombadil.ts) in Node.

```sh
pnpm bombadil check examples/models/cart.bombadil.ts --seed 12 --runs 200 --steps 50
```

Now try the [broken cart](examples/models/cart-bug.bombadil.ts). It reads the price with `peek()` inside a computed total. With seed 12, 13 actions shrink to a single price change, `["updatePrice", 125]`. The total stays at 300 cents.

```sh
pnpm bombadil check examples/models/cart-bug.bombadil.ts --seed 12
```

A finding exits with code 2. Open the reported run directory to see the verified `regression.ts` preview. The preview filename keeps deliberate bugs out of your normal test run.

## Explore in Chrome

[**Bombadil**](https://antithesishq.github.io/bombadil/) drives real clicks in Chrome. The pinned browser driver supports Apple silicon and Linux x64 or arm64. Install Chrome locally. Use `--headed` to watch a run.

```sh
pnpm bombadil explore examples/components/quantity-bug.bombadil.tsx \
  --time-limit 10s --write-test examples/components/quantity-bug.test.ts
```

If the run finds the bug, the CLI checks the shorter trace in a fresh Vitest process and again in Chrome. If Chrome needs the original steps, it tries those too. Browser-only findings keep their evidence and exit 2 without writing a misleading test. Existing test files are preserved.

Run the new test with `pnpm exec vitest run examples/components/quantity-bug.test.ts`. It should fail. Switch `quantityScenario(false)` to `quantityScenario(true)` in [the broken fixture](examples/components/quantity-bug.bombadil.tsx) to try the fix and rerun. The [checked-in regression](examples/components/quantity.regression.test.ts) already exercises the fixed component.

## Exercise timers and browser APIs

The [toast example](examples/components/toast.bombadil.tsx) advances a four-second timeout in a single action. Use [a scoped clock](docs/scenarios.md#control-a-timer) to run the same scenario in Vitest and Chrome, even when application code calls global timers. For dialog and popover state, [opt into jsdom shims](docs/scenarios.md#simulate-dialog-and-popover-state-in-jsdom). Keep native dismissal and focus checks in Chrome.

```sh
pnpm bombadil check examples/components/toast.bombadil.tsx --dom --seed 12 --runs 3 --steps 10
```

## Write a scenario

Default-export a scenario from a module such as `quantity.bombadil.tsx`. Create fresh props on every attempt. Actions are evaluated against the current UI and each property runs on mount and after every action.

```tsx
import { choose, defineComponent } from 'preact-bombadil';
import { Quantity } from './Quantity.js';

export default defineComponent({
  props: () => ({ max: 3 }),
  render: props => <Quantity {...props} />,
  actions: ({ screen, click, setProps }) => ({
    add: click(screen.getByRole('button', { name: 'Add' })),
    remove: click(screen.getByRole('button', { name: 'Remove' })),
    setLimit: choose([0, 1, 3], max => setProps({ max }))
  }),
  properties: {
    withinLimit({ screen, props }) {
      const count = Number(screen.getByRole('status').textContent);
      return count <= props.max || `Count ${count} exceeds limit ${props.max}`;
    }
  }
});
```

The [complete example](examples/components/quantity.bombadil.tsx) includes a component. You can also explore directly in a test. Use the jsdom environment for components and the default Node environment for models.

```ts
// @vitest-environment jsdom
import { test } from 'vitest';
import { check } from 'preact-bombadil';
import scenario from './quantity.bombadil.js';

test('quantity stays within bounds', async () => {
  await check(scenario, { seed: 42, runs: 5, steps: 10, requireActions: ['add'] });
});
```

## Can a stale response undo a user action?

Start a refresh, mark a message as read, switch folders twice, then deliver the first response. The folder name matches again, but the response predates the edit. The [inbox scenario](examples/models/inbox.bombadil.ts) captures the server value when the request starts and checks that a message stays read. The [test](examples/models/inbox.test.ts) replays the same five steps with and without a generation check.

```sh
pnpm bombadil check examples/models/inbox.bombadil.ts --seed 12 --runs 5 --steps 18
```

For code that calls `fetch`, [the quote scenario](examples/models/quote.bombadil.ts) lets the runner decide when each currency's response arrives. Try the broken version first.

```sh
pnpm bombadil check examples/models/quote-bug.bombadil.ts --seed 12 --runs 4 --steps 20
```

With this seed, the user switches to USD and the older EUR response arrives. The property fails with `Showing EUR for USD` in two actions. The [fixed version](examples/models/quote.test.ts) also checks the reverse delivery order, where USD arrives first. Require the search to reach the conditional property at least once.

```sh
pnpm bombadil check examples/models/quote.bombadil.ts --seed 12 --runs 4 --steps 20 \
  --require-action respond --require-property selectedCurrency
```

See [controlling fetch](docs/scenarios.md#control-fetch) for send-time snapshots and failed requests. You can [save a confirmed trace](docs/running.md#keep-several-cases-for-one-scenario) from a previous run and give it a descriptive test name.

## More properties to try

| Property                                                                 | Example                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| The displayed total agrees with the model after edits and clicks         | [Cart bound to Signals](examples/components/cart-view.bombadil.tsx) |
| The latest search owns the result even when older requests finish later  | [Out-of-order responses](examples/components/search.bombadil.tsx)   |
| An async computed retains its last good result when a refresh fails      | [Async signal refresh](examples/models/refresh.bombadil.ts)         |
| A computed total tracks all its inputs, even when only the price changes | [Signals model](examples/models/cart.bombadil.ts)                   |
| A batch has no intermediate effect values and disposal stops observers   | [Effects and snapshots](packages/signals/test/signals.test.ts)      |
| A counter belongs to its item after insertion or reordering              | [Keyed list](examples/components/rows.bombadil.tsx)                 |
| A component owns exactly one room subscription while mounted             | [useModel lifetime](examples/components/room.bombadil.tsx)          |
| Portals disappear on cleanup                                             | [Component tests](packages/preact/test/component.test.tsx)          |

Read the [scenario guide](docs/scenarios.md) for action inputs, callbacks, request ordering and model lifetimes. See [running and debugging](docs/running.md) for CLI flags, limits and failure artifacts.

## Agent skills

The [model](skills/preact-bombadil-models/SKILL.md), [view](skills/preact-bombadil-views/SKILL.md) and [regression](skills/preact-bombadil-regressions/SKILL.md) skills teach coding agents how to use the packages in a consumer app. Install the [packages](docs/local-install.md) separately. To copy the skills into a Codex project, run this from that project with the path to your checkout.

```sh
npx skills add /path/to/preact-bombadil --agent codex --copy \
  --skill preact-bombadil-models preact-bombadil-views preact-bombadil-regressions
```

Try “Use $preact-bombadil-views to check whether the cart total goes stale when I change the price. Keep a verified regression if it does.” The CLI suite runs the TypeScript examples directly from the three skills.

## Workspace

| Package                                      | Responsibility                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| [preact-bombadil](packages/preact)           | Mount components, query the DOM, change props and flush Preact updates |
| [@preact-bombadil/signals](packages/signals) | Exercise Signals and `createModel` stores in Node or with a view       |
| [@preact-bombadil/core](packages/core)       | Describe actions, check properties, minimize failures and replay steps |
| [@preact-bombadil/cli](packages/cli)         | Drive Chrome with Bombadil and produce confirmed Vitest tests          |

Run `pnpm verify` for the build, type checks, Vitest suite and formatting. Run `pnpm test:cli` for real CLI checks and `pnpm test:browser` for Chrome end-to-end coverage. All examples import the built packages, so run `pnpm build` after source changes when using the CLI directly.

## Releases

Run `pnpm changeset` for consumer-facing changes. Changesets keeps the four packages on one version and opens a release PR on `main`. Merging it stages the packages for npm approval. See the [release guide](.changeset/README.md) for setup, dry runs and approval.
