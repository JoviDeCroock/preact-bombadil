---
name: preact-bombadil-models
description: Use when testing Preact Signals stores or createModel models with preact-bombadil in Node, including autoModel command discovery, input domains and computed value invariants.
---

# Exercise a Signals model

Start with the user's real model factory and one invariant the user cares about. Read the model, existing tests, package scripts and installed types first. For stale rendered output use `preact-bombadil-views`. For a known failing trace use `preact-bombadil-regressions`.

Work in the consuming package. Look for `@preact-bombadil/signals`, `@preact/signals-core`, Vitest and, for shell commands, `@preact-bombadil/cli`. Use the project's package manager. These packages may come from private workspace archives. If missing, follow the project's local installation instructions or identify the exact missing dependency. Don't guess a registry version.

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

- Discovery offers own enumerable top-level methods. Zero-arity methods run without arguments by default. If a method's runtime `length` is positive, omitting inputs fails during enumeration. Supply a nonempty list of distinct JSON argument **tuples** for each parameterized method, e.g. `transfer: [['A', 1], ['B', 0]]`. Set `inputs: { reset: false }` to exclude a method. Type-check the scenario. `createModel` wrappers hide arity at runtime, so JavaScript and transpile-only tests can silently omit arguments.
- Guard only genuinely unavailable transitions. Here `take` assumes a caller contract requiring stock. If empty takes must be safe, remove that guard and test them. Use `defineModel` with explicit `actions: m => ({ ... })`, `choose` and named properties for nested commands, dynamic domains or a strict allowlist.
- Only `autoModel` adds `signalsHealthy`. It reads signals and computeds via `peek()`, follows own enumerable data fields and rejects non-finite numbers inside signal values. Check getters, Map/Set entries and business rules explicitly. Expose at least one signal. Use `allowNonFinite: true` only for intentional sentinels. Both adapters provide `noActionErrors` for action exceptions. Properties return `true` on success, `false` or a diagnostic string on failure.

## Verify the behavior

```sh
pnpm exec preact-bombadil check stock.bombadil.ts --seed 12 --runs 5 --steps 10 --require-action add --require-action take
```

Expect exit 0. Inspect `hits` in the printed run directory's `verification.json`. Without a CLI, import `check` from `@preact-bombadil/signals` and inspect the result of `await check(scenario, { seed: 12, runs: 5, steps: 10, requireActions: ['add', 'take'] })` inside a Vitest test. A missing required action is a coverage problem. Check the guard, domain and budget before drawing conclusions.

For a sensitivity check, temporarily introduce an off-by-one in a disposable copy and verify the invariant fails. Never leave a deliberate bug in the app. Report commands, seed, exercised actions and limits. Exit 2 means a finding, possibly unconfirmed. Keep the original trace and verify it before saving a regression. Exit 1 means the run did not establish the property.
