---
name: preact-bombadil-regressions
description: Use when reproducing or shrinking a preact-bombadil failure, saving it as a Vitest regression, or diagnosing unconfirmed Bombadil traces, InvalidStep, properties skipped at the final step or --save output collisions.
---

# Keep a reproducible failure

Work in the consuming package. Inspect the default-exported scenario, existing tests, local scripts, CLI help and original run artifacts. Preserve the seed, budget, ordered JSON steps, property, failure kind, versions and original output. Keep traces local. They can contain app data. Verify actions use isolated fixtures before re-executing them.

Use the project's package manager with its installed `@preact-bombadil/cli` and Vitest. If either is missing, follow the project's setup instructions for Vitest and the CLI. In the preact-bombadil source workspace run `pnpm build` and substitute `pnpm bombadil` for `pnpm exec preact-bombadil`.

## Reproduce first

If a saved test exists, run that exact test first. If a confirmed run has `finding.json` and CLI help supports `save`, use the recorded steps below when asked to keep it. Otherwise repeat the original command and budget. Use `check` without `--dom` for pure models, `check --dom` for components with jsdom, or `explore` for Chrome. `explore` runs a **new search**. For a finite state graph, repeat `catalog` with the original bounds and `--dom` for views. Exit 1 can mean the graph is partial. A seed applies only to `check`. Preserve already verified steps when another search might lose a rare interaction.

For example, given a default export in `toggle.bombadil.tsx` and a stale label after `press`, run these separately. A failure from the first command is expected.

```sh
pnpm exec preact-bombadil check toggle.bombadil.tsx --dom --seed 12 --runs 2 --steps 4 --save
pnpm exec vitest run toggle.regression.test.ts
```

Read stdout and stderr **before** running the test.

- **0** means the search passed at that budget. Check coverage with `--require-action press` where appropriate. A passing search alone cannot demonstrate that a reported bug was fixed.
- **1** means setup, execution or coverage failed. Check the first error, jsdom environment, JSX transform, action guards and project test discovery.
- **2** means a finding. Require confirmation and inspect the actual `Wrote` or `Appended to` path. Shrinking tries deleting steps while preserving the property and failure kind. The CLI confirms in fresh Vitest and, for `explore`, Chrome too. A divergent reduction may fall back to the original steps. A missing jsdom API can leave a Chrome-only finding in `replay/report.json`. Check the reported environment. For `Unconfirmed` or `No test written`, keep the artifacts and investigate shared signals, real timers, network or browser-only behavior. Do not claim a regression. Retry with `--max-shrinks 0` to isolate reduction issues.

## Preserve evidence and prove the test

For a previous confirmed run, substitute the actual scenario and run directory. This writes a test after fresh confirmation, including Chrome for browser findings. Run it before fixing the bug. Use only a trusted local artifact.

```sh
pnpm exec preact-bombadil save toggle.bombadil.tsx --from .bombadil/run-EXAMPLE --title "toggle updates its label"
```

- A successful `save` command exits 0. Check the printed destination. Exit 1 means the command could not keep the case. A previously fixed trace may no longer reproduce. Do not undo the user's fix to force confirmation.
- For a new search, `--save` groups distinct replays in a generated sibling `<name>.regression.test.ts`. Use `--title` for a behavior-specific name. Identical property and steps count as a duplicate even under a new title. Only `This replay is already saved` confirms a duplicate. Run the existing suite in that case. `Keeping existing test. Saving a preview instead.` means a path collision. The existing test might be unrelated. Preserve the entire generated file including formatting and footer comments. Edited files may get a separate sibling.
- Use `--write-test path/to/name.test.ts` to create a separate test. With neither flag, or when the destination is occupied, check for a run-local `regression.ts` preview. Never overwrite an existing test. If the installed CLI lacks `save`, preserve the confirmed preview's replay body and adjust the scenario import for its new location.

If only exact steps are available, import the original scenario in a focused test. Adapt this example to the recorded property and steps. For pure models use the Node environment.

```ts
// @vitest-environment jsdom
import { test } from 'vitest';
import scenario from './toggle.bombadil.js';

test('toggle updates its label', async () => {
  await scenario.replay(['press'], { property: 'matchesFreshRender' });
});
```

If two findings are already fixed, recover each property's name and ordered steps from its own confirmed preview or `finding.json`. Add two descriptively named tests in a separate hand-maintained file. Run both and report each observed result. Cite historical red evidence separately if available.

For a live bug, require the test to go red for the **original reason** at the expected step. Replay checks all properties. An import error, missing property or different violation proves nothing. Keep the scenario alongside the test. If a fix is in scope, rerun the unchanged test and original search after the fix.

## Diagnose a replay that stays red

- **`InvalidStep`** means an action was unavailable. Inspect the first such step. If the fix intentionally prevents it, replay the reachable prefix in a focused test and assert the guard or disabled control explicitly. Never swallow divergence.
- **`Property "…" was skipped at the final step`** means the named check's condition was false at the end. Earlier evaluations and campaign coverage cannot satisfy this replay. Keep the steps and `{ property }` intact while diagnosing it.

For a skip, inspect the final action, the user's recorded choice, pending requests and the property guard. Look for a hint such as `Pending requests: #2 ("GET /probe")`. An empty result can start a follow-up read. Check which queue the guard uses before acting on the hint. IDs are local to a queue, and the message can include unrelated work. If the check requires an empty queue, answer the follow-up through an available response action in a separate replay. For example, after switching to USD and receiving the old EUR response, the fixed store correctly shows nothing. A guard requiring visible text now skips. In the scenario, guard on the recorded switch and a pending USD request, then assert that the display is blank. See `preact-bombadil-models` for both response orders.

If the rule genuinely applies only after all replies, preserve the short trace as evidence. Add a separate replay that finishes the pending work and checks the final result. Test any required behavior during loading separately. Never drop the property name, return success on a skip or add an unrelated action to force a pass.

After correcting a guard, rerun the same named replay. When a disposable pre-fix copy is available, check that it still fails for the original reason there and passes on the fix. If the check still skips, report the gap explicitly.

Report the exact paths, runner, seed if applicable, reduced steps, expected versus observed failure, and red/green results. Distinguish a manual Vitest replay from a browser-confirmed finding. If only a reproducer was requested, leave the production code untouched and state that the regression currently fails.
