---
name: preact-bombadil-models
description: Use when testing Preact Signals stores or createModel models with preact-bombadil in Node, including autoModel command discovery, input domains, fake fetch responses, async races, virtual timers, polling, retries and conditional property coverage.
---

# Exercise a Signals model

Start with the user's real model factory and one invariant the user cares about. Read the model, existing tests, package scripts and installed types first. For stale rendered output use `preact-bombadil-views`. For a known failing trace use `preact-bombadil-regressions`.

Work in the consuming package. Look for `@preact-bombadil/signals`, `@preact/signals-core`, Vitest and, for shell commands, `@preact-bombadil/cli`. Use the project's package manager. Check installed exports and CLI help before using newer helpers. If missing, follow project installation instructions or identify the exact missing dependency.

## Build a scenario

Audit every exposed function before exploring. Isolate network, storage and destructive effects with fakes. A new model must own all mutable signals on every attempt. Describing a shared singleton in `create` will leak state into shrinking. Use `scope.onCleanup` for external resources. The adapter calls the returned model's `Symbol.dispose` automatically.

Adapt this runnable `stock.bombadil.ts` example by importing the app's model. Keep the default export free of test registration.

```ts
import { createModel, signal } from '@preact/signals-core';
import { autoModel } from '@preact-bombadil/signals';

const Stock = createModel(() => {
  const count = signal(0);
  return {
    count,
    add(n: number) {
      count.value += n;
    },
    take() {
      count.value--;
    }
  };
});

export default autoModel({
  create: () => new Stock(),
  inputs: { add: [[1], [3]] },
  when: { take: m => m.count.peek() > 0 },
  properties: { nonNegative: m => m.count.peek() >= 0 }
});
```

- Discovery offers own enumerable top-level methods. Zero-arity methods run without arguments by default. If a method's runtime `length` is positive, omitting inputs fails during enumeration. Supply a nonempty list of distinct JSON argument **tuples** for each parameterized method, e.g. `transfer: [['A', 1], ['B', 0]]`. Set `inputs: { reset: false }` to exclude a method. Type-check the scenario. `createModel` wrappers hide arity at runtime, so JavaScript and transpile-only tests can silently omit arguments. When supported, `explicitInputs: true` requires domains even for wrapped methods. Use `[[]]` for a no-argument method or `false` to exclude it.
- Guard only genuinely unavailable transitions. Here `take` assumes a caller contract requiring stock. If empty takes must be safe, remove that guard and test them. Use `defineModel` with explicit `actions: m => ({ ... })`, `choose` and named properties for nested commands or a strict allowlist. For changing inputs, `autoModel` accepts providers such as `inputs: { remove: m => m.ids.peek().map(id => [id] as const) }`. Returning `[]` disables the command until IDs appear. A static empty list is invalid.
- Only `autoModel` adds `signalsHealthy`. It reads signals and computeds via `peek()`, follows own enumerable data fields and rejects non-finite numbers inside signal values. Check getters, Map/Set entries and business rules explicitly. Expose at least one signal. Use `allowNonFinite: true` only for intentional sentinels. Both adapters provide `noActionErrors` for action exceptions. Properties return `true` on success, `false` or a diagnostic string on failure.

## Explore a request race

When the model awaits a request that another action must answer, returning that promise blocks the run. With `defineModel`, use `refresh: () => { void model.refresh() }` if the method handles its errors. With `autoModel`, list such methods in `background: ['refresh']`. Keep ordinary async commands awaited.

For stores using global fetch, install `fakeFetch(scope, options)` from `@preact-bombadil/signals` inside `create(scope)` before constructing the model. Return the fake alongside the model. Scope cleanup restores fetch. For concurrent or paired fixtures use `install: false` and inject `net.fetch` into each instance. If the installed version only has `requests()`, inject its `send` as a dependency and resolve IDs explicitly.

A wrapper hides nested methods from discovery. Use explicit actions and register nested disposable stores with `ownModel`. In `quote.bombadil.ts`, switching to USD should clear the old quote immediately. A late EUR response must leave the display blank while USD is pending and leave USD visible once it arrives.

Record the user's choice in the fixture action (`switched`). Use that choice and the fake's pending requests to decide **when** to check. Read the store's output inside the assertion. A guard like `shown.peek() !== ''` would skip the check precisely when the fix correctly keeps the display blank.

```ts
import { createModel, signal } from '@preact/signals-core';
import {
  defineModel,
  fakeFetch,
  ownModel,
  when,
  whenSettled
} from '@preact-bombadil/signals';

const Store = createModel(() => {
  const shown = signal('');
  let latest = 0;
  async function load(currency: string) {
    const id = ++latest;
    shown.value = '';
    const value = await (await fetch('/quote/' + currency)).text();
    if (id === latest) shown.value = value;
  }
  return { shown, load };
});

export default defineModel({
  create(scope) {
    const net = fakeFetch(scope, { lane: call => call.path.slice(7) });
    const model = ownModel(scope, new Store());
    void model.load('EUR');
    return { model, net, switched: false };
  },
  actions: m => ({
    switchToUSD:
      !m.switched &&
      (() => {
        m.switched = true;
        void m.model.load('USD');
      }),
    respond: m.net.respond(call => new Response(call.lane))
  }),
  properties: {
    blankWhilePending: when(
      m => m.switched && m.net.pendingIn('USD') > 0,
      m => m.model.shown.peek() === ''
    ),
    latestWins: whenSettled(
      m => m.net,
      m => m.model.shown.peek() === (m.switched ? 'USD' : 'EUR')
    )
  }
});
```

In `quote.test.ts`, first switch with EUR already visible. Then switch while EUR is pending and try both response orders. The first two traces end with USD pending, so `whenSettled` alone would miss the stale display. Naming a property requires it to run at the final step. In a disposable copy, removing the immediate clear should fail the first test. Removing the generation check should fail the other two.

```ts
import { test } from 'vitest';
import scenario from './quote.bombadil.js';

test('switching clears a visible EUR quote immediately', async () => {
  await scenario.replay([['respond', 'EUR'], 'switchToUSD'], {
    property: 'blankWhilePending'
  });
});

test('a stale response leaves the display blank while USD is pending', async () => {
  await scenario.replay(['switchToUSD', ['respond', 'EUR']], {
    property: 'blankWhilePending'
  });
});

test('a late EUR response cannot replace USD', async () => {
  await scenario.replay(['switchToUSD', ['respond', 'USD'], ['respond', 'EUR']], {
    property: 'latestWins'
  });
});
```

- For stale reads, set `capture: call => server.read(call.path)` with synchronous cloneable data. Each request gets an independent snapshot at send time. For a read-only API offer `respond: net.respond(call => Response.json(call.snapshot))` and `fail: net.respond(() => new Response(null, { status: 503 }))`. Model transport failure separately with `choose(net.lanes, lane => net.reject(lane))`.
- The default lane is method plus pathname, oldest first. Split it by account or query using `lane` when order matters. To reorder within a lane use explicit pending IDs. Avoid putting request bodies or sensitive headers in step inputs.
- Keep safety properties active during loading. For a post-load assertion use `whenSettled(m => m.net, m => m.model.rows.peek().length <= 10)`, or `when(predicate, check)` for a different condition. A skip is visible in coverage. Returning true while busy hides whether the check ever ran.

## Control a poll or retry

Prefer an injected `clock()` when the store takes timer dependencies. For code using global timers and `Date.now()`, import `clock` from `@preact-bombadil/signals` and create `const time = clock(scope, { install: true })` inside `create` **before** constructing the store. Return `{ time, model: ownModel(scope, new Store()) }` with explicit `defineModel` actions such as `poll: m.time.pending > 0 && (() => m.time.advance(5000))`. The clock starts at zero. Pass `now` for a fixed epoch when needed.

Advance time in a separate action. An action waiting on its own virtual timer blocks the next step. Offer a response action for fetches started by the poll. Test boundaries with separate actions. Run `time.advance(4999)`, check that no retry has started, then run `time.advance(1)` and check for one retry. Never combine installed clocks with Vitest fake timers, concurrent scenarios or paired models in the same realm. Cleanup restores the original globals.

## Verify the behavior

```sh
pnpm exec preact-bombadil check stock.bombadil.ts --seed 12 --runs 5 --steps 10 --require-action add --require-action take
```

Expect exit 0. Inspect `hits` in the printed run directory's `verification.json`. Without a CLI, import `check` from `@preact-bombadil/signals` and inspect the result of `await check(scenario, { seed: 12, runs: 5, steps: 10, requireActions: ['add', 'take'] })` inside a Vitest test. For conditional checks inspect `coverage[name]` in the same artifact. `--require-property name` requires at least one check, including setup. Check `afterAction` and response hits to assess exploration. They can come from different attempts. Use a named replay to prove the exact sequence. A missing required action is a coverage problem. Check the guard, domain and budget before drawing conclusions.

For a sensitivity check, temporarily introduce an off-by-one in a disposable copy and verify the invariant fails. Never leave a deliberate bug in the app. Report commands, seed, exercised actions and limits. Exit 2 means a finding, possibly unconfirmed. Keep the original trace and verify it before saving a regression. Exit 1 means the run did not establish the property.
