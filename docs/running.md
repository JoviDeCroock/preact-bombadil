# Running and debugging

Run commands from the workspace root after `pnpm install --frozen-lockfile` and `pnpm build`. Use a default-exported scenario in a module that can be imported without running any tests.

## Choose a runner

| Goal                           | Command                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Check a Signals model in Node  | `pnpm bombadil check examples/models/cart.bombadil.ts --seed 12`                                     |
| Catalogue finite UI states     | `pnpm bombadil catalog examples/components/stepper.bombadil.tsx --dom`                               |
| Explore a component in jsdom   | `pnpm bombadil check examples/components/cart-view.bombadil.tsx --dom --runs 5 --steps 10 --seed 27` |
| Exercise real clicks in Chrome | `pnpm bombadil explore examples/components/cart-view.bombadil.tsx --time-limit 10s`                  |
| Watch an async bug in Chrome   | `pnpm bombadil explore examples/components/search-bug.bombadil.tsx --headed`                         |

`check` uses Vitest to load the scenario. It defaults to 25 fresh fixtures, up to 30 actions each, and a random unsigned 32-bit seed. It chooses an available name and then one of its inputs. Pass `--seed`, `--runs` and `--steps` to repeat the search. Reproducibility requires the same scenario, action ordering, runner version and deterministic inputs. Component tests need jsdom and the project's JSX transform configured for Preact. For plain JSX files, `/** @jsxImportSource preact */` works in this workspace.

The CLI prints per-action hit counts. Give a short-lived action more chances with a scenario option such as `weights: { pick: 5 }`. Both `check` and `explore` use positive integer weights on available names, then select an input within the chosen name. Other names have weight one. Use `--require-action pick` when exercising that action is essential.

In code, `await check(scenario, { seed: 12, runs: 50, steps: 20 })` returns `{ seed, runs, actions, hits, coverage }`. A run with no available actions can terminate early. A campaign that executes zero actions raises an error. Add `requireActions: ['remove', 'updatePrice']` to require coverage of specific actions across the whole campaign. Set `maxShrinks` to bound the number of candidate replays, with a default of 200.

`explore` bundles the fixture with esbuild and runs [Bombadil](https://antithesishq.github.io/bombadil/) against a local file in Chrome. It defaults to 10 seconds, headless. Declared click actions use native, hit-tested browser input. The driver can scroll a target into view. Commands such as prop changes, request resolution and calls to `user.keyboard` run inside the page. A browser run reports how many native clicks it performed and warns about offered action names that it never exercised.

For a dialog, offer `dismiss: dialog.open && press('Escape')` using the fixture's `press` helper. Chrome sends a real key press to the focused element. Other supported keys are Tab, the arrow keys, Home and End. Offer each key at most once per state. In Vitest, `press` uses Testing Library. Scripted `user.keyboard('{Escape}')` events in Chrome do not trigger native dialog dismissal.

Some jsdom versions lack dialog and popover methods. For explicit opens and closes, opt into [fixture-scoped DOM shims](scenarios.md#simulate-dialog-and-popover-state-in-jsdom). Without a shim, a recognized missing API in `check --dom` exits 1 with a hint. When this blocks confirmation of a Chrome finding, the CLI reduces and replays the trace in Chrome and keeps the browser evidence without emitting a Vitest test. Each candidate starts a new browser session. Limit attempts with `--max-shrinks` or use zero to replay the original only.

Chrome checks components after the [next animation frame](automatic.md#keep-the-live-tree-mounted). Timed exploration stops offering new actions during the last 250 ms to let the final action settle and the driver capture the result. A run that still ends mid-action exits 1.

`catalog` explores a [bounded state graph](controls.md) in Node or jsdom and saves observations, enabled steps and transitions in `verification.json`. Partial graphs exit 1 and name the limit reached.

All three runners accept repeated `--require-action` flags. A campaign that misses one of these actions exits 1, even if all the properties it checked passed. Set `--max-shrinks 0` to replay the original steps without trying shorter candidates. Fresh-process confirmation still runs.

```sh
pnpm bombadil check examples/models/cart.bombadil.ts --seed 12 \
  --require-action remove --require-action updatePrice
```

## Check which properties ran

Use `--require-property selectedCurrency` with `check`, `catalog` or `explore`. Repeat the flag for multiple properties or set `requireProperties: ['selectedCurrency']` in code. A passing search must have evaluated each named property at least once. An unknown or always-skipped name fails the coverage requirement. A violation still takes priority.

The CLI reports property counts and warns about checks that never ran or ran only at setup. Inspect `coverage` in `verification.json` for Vitest or `report.json` for Chrome. Counts exclude shrinking, confirmation and the implicit action error check. Catalog counts the initial state and each explored edge once, excluding repeated prefixes.

| Field         | Meaning                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------- |
| `checked`     | Evaluations including setup and failing checks                                                          |
| `skipped`     | Observations where a [property condition](scenarios.md#check-a-property-only-when-it-applies) was false |
| `afterAction` | Evaluations after an action, a subset of `checked`                                                      |

An empty queue at setup can satisfy `--require-property`. Check `afterAction` for later evaluations. Even a response hit and a checked property can come from different attempts. Use a named replay to verify a particular sequence.

## Turn a finding into a regression

All commands accept `--out <directory>`. Use `--save` to write a confirmed finding beside the scenario as `<name>.regression.test.ts`, or `--write-test <path.test.ts>` to choose another path. For example, this deliberately failing model produces a Node test.

```sh
pnpm bombadil check examples/models/cart-bug.bombadil.ts --seed 12 \
  --write-test examples/models/cart-bug.test.ts
pnpm exec vitest run examples/models/cart-bug.test.ts
```

1. The runner records action names and concrete JSON inputs up to the first failing property.
2. The reducer tries deleting chunks of actions. It only accepts a candidate that still fails the same property with the same failure kind. While searching, the reducer skips steps that have become unavailable, such as a response after a deleted request. It strictly replays the resulting sequence. A different property or a switch from returning false to throwing disqualifies a candidate.
3. The CLI repeats the candidate in a fresh Vitest process. For a browser finding, it also drives those steps again in a fresh Chrome session. If the shorter trace diverges, it tries the original steps from the seeded run or browser.
4. A confirmed interaction becomes a small Vitest test. It imports the scenario, replays its actions and checks all properties. The named property must exist and run at the final step. Renaming, removing or skipping it makes the test fail explicitly. If a fix disables or removes a control, the recorded interaction can become impossible. Replay raises `InvalidStep` in that case. Replace the impossible step with a check that the control is disabled or absent.

If a final check skips, the message includes tracked pending requests, for example `Pending requests: #2 ("GET /probe").` An empty page may have started a follow-up read. Check the guard's queue before adding a response step. IDs are local to each queue, and unrelated work can appear in the hint. Timeouts use the same format. The hint contains IDs and lane names only, so choose lanes without sensitive data.

By default, the CLI writes a `regression.ts` preview in the run directory. Use `--write-test` to give the test a discoverable filename and the correct relative import for its final location. The CLI uses a locally installed oxfmt or Prettier. It leaves occupied paths untouched and writes a preview instead. If replay cannot reproduce the finding, the CLI keeps the evidence and skips test generation.

## Keep several cases for one scenario

Add `--save` during a search to create a suite beside the scenario. The CLI names each test from its property and actions. Use `--title` to describe the behavior in your own words.

Already have a confirmed run? Before fixing the bug, substitute its actual run directory below. The `save` command reads `finding.json` and rechecks the exact steps in fresh Vitest and, for a browser finding, Chrome. It does not repeat the search.

```sh
pnpm bombadil save examples/models/quote-bug.bombadil.ts \
  --from .bombadil/run-EXAMPLE --title "switching to USD ignores a late EUR quote"
pnpm exec vitest run examples/models/quote-bug.regression.test.ts
```

- Distinct traces append to an intact generated suite for the same scenario and environment. The same property and steps count as a duplicate even with a new title. If you see `This replay is already saved`, run the existing suite.
- Keep generated footer comments and formatting intact to allow appends. For edited or older files, the CLI tries a separate sibling with a property name and trace hash. On a collision, inspect the run-local preview and choose a fresh path with `--write-test`.
- Use only trusted run artifacts. If a fix has already landed, `save` will refuse a trace that no longer fails. You can still adapt the confirmed preview into a hand-maintained test and verify the fixed behavior.

The `save` command exits 0 for a saved or duplicate case and 1 if it cannot confirm or save it. Search commands keep their own exit codes even with `--save`.

| Exit code | Meaning                                                                               |
| --------- | ------------------------------------------------------------------------------------- |
| 0         | Search passed or catalog completed, possibly with only a terminal initial state       |
| 1         | Setup, coverage, driver or execution problem, or an incomplete catalog                |
| 2         | Violation found, including a finding that could not be reproduced outside the browser |

## Inspect the evidence

Each CLI invocation uses a new directory under `.bombadil/` or the path passed to `--out`. The CLI creates a local `.gitignore` for the artifacts. The temporary harness lives inside the run directory. If your Vitest include pattern excludes that directory, the CLI briefly places a guarded test beside the scenario. It skips during ordinary Vitest runs. These files can contain application code, action inputs and screenshots. Keep them local unless you have checked their contents.

| File                                       | What to look for                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `verification.json`, `vitest.log`          | Seed, run number, original and reduced steps for seeded failures, or the Vitest result for Chrome |
| `confirmation/verification.json`           | Outcome of replay in a fresh Vitest process                                                       |
| `report.json`, `trace.bin`, `bombadil.log` | Original browser report, Bombadil recording and driver log                                        |
| `replay/report.json`                       | Independent Chrome replay of the reduced trace                                                    |
| `original/`                                | Confirmation and replay evidence when the full trace was needed                                   |
| `finding.json`                             | Confirmed scenario, environment, property, failure kind and steps used by `save`                  |
| `regression.ts`                            | Reviewable preview when no new test path was used                                                 |

## Current limits

- Exploration covers the actions and finite inputs you declare. A passing run gives evidence about those sequences. It cannot prove the property for every possible interaction.
- The Chrome fixture is a standalone bundle. It sets `process.env.NODE_ENV` to `test` and supplies Vite-style `import.meta.env` defaults (`MODE: 'test'`, `DEV: true`, `PROD: false`, `SSR: false`, `BASE_URL: '/'`). It does not import environment files or application-specific Vite plugins. Replace server routes, page navigations and real network dependencies in the fixture. Browser exploration requires locally installed Chrome on a supported Bombadil platform.
- Vitest simulates clicks with Testing Library. Native trust, geometry and browser default behavior may differ. The extra Chrome replay protects against a reduction that only fails in jsdom.
- Reductions remove actions and preserve their arguments. The result can still contain redundant steps, especially when request IDs depend on earlier actions or the shrink budget runs out.
- Keep shared state, uncontrolled timers and real network responses out of a scenario. Use the [request helper and cleanup hooks](scenarios.md) to make the order of events explicit.
- Exploration in Vitest uses the requested run, step and reduction budgets without a fixed wall-clock cutoff. Actions and settle hooks have a configurable five-second timeout each. If a check is slow, use smaller `--runs`, `--steps` or `--max-shrinks` values. Ordinary tests in your project still use your Vitest timeout.
