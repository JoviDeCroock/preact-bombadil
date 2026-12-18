---
name: preact-bombadil-regressions
description: Use when reproducing or shrinking a preact-bombadil failure, saving it as a Vitest regression, or diagnosing unconfirmed Bombadil traces, InvalidStep or --save output collisions.
---

# Keep a reproducible failure

Work in the consuming package. Inspect the default-exported scenario, existing tests, local scripts, CLI help and original run artifacts. Preserve the seed, budget, ordered JSON steps, property, failure kind, versions and original output. Keep traces local. They can contain app data. Verify actions use isolated fixtures before re-executing them.

Use the project's package manager with its installed `@preact-bombadil/cli` and Vitest. If either is missing, follow the project's setup instructions for Vitest and the private CLI. In the preact-bombadil source workspace run `pnpm build` and substitute `pnpm bombadil` for `pnpm exec preact-bombadil`.

## Reproduce first

If a saved test exists, run that exact test first. Otherwise, repeat the original command and budget. Use `check` without `--dom` for pure models, `check --dom` for components with jsdom, or `explore` for Chrome. The latter runs a **new search**. A seed applies only to `check`. Preserve already verified steps when another search might lose a rare interaction.

For example, given a default export in `toggle.bombadil.tsx` and a stale label after `press`, run these separately. A failure from the first command is expected.

```sh
pnpm exec preact-bombadil check toggle.bombadil.tsx --dom --seed 12 --runs 2 --steps 4 --save
pnpm exec vitest run toggle.regression.test.ts
```

Read stdout and stderr **before** running the test.

- **0** means the search passed at that budget. Check coverage with `--require-action press` where appropriate. A passing search alone cannot demonstrate that a reported bug was fixed.
- **1** means setup, execution or coverage failed. Check the first error, jsdom environment, JSX transform, action guards and project test discovery.
- **2** means a finding. Require confirmation and inspect the actual `Wrote` path. Shrinking tries deleting steps while preserving the property and failure kind. The CLI confirms in fresh Vitest and, for `explore`, Chrome too. A divergent reduction may fall back to the original steps. For `Unconfirmed` or `No test written`, keep the artifacts and investigate shared signals, real timers, network or browser-only behavior. Do not claim a regression. Retry with `--max-shrinks 0` to isolate reduction issues.

## Preserve evidence and prove the test

`--save` chooses a sibling `<name>.regression.test.ts`. Alternatively use `--write-test path/to/name.test.ts` for a new path. With neither flag, or when the destination exists, a confirmed run writes a `regression.ts` preview in the run directory. Never overwrite an existing test. A preview's import is relative to its location. For an already verified preview, preserve the replay body and adjust the scenario import in a new test, or rerun with a free destination.

If only exact steps are available, import the original scenario in a focused test. Adapt this example to the recorded property and steps. For pure models use the Node environment.

```ts
// @vitest-environment jsdom
import { test } from 'vitest';
import scenario from './toggle.bombadil.js';

test('toggle updates its label', async () => {
  await scenario.replay(['press'], { property: 'matchesFreshRender' });
});
```

Require the test to go red for the **original reason** at the expected step. The `property` option requires that name to exist. Replay still checks all properties. An import error, missing property or different violation proves nothing. Keep the scenario alongside the test. If a fix is in scope, rerun the unchanged test and original search after the fix. For `InvalidStep` inspect the first unavailable action. If the fix intentionally prevents it, replay the reachable prefix and assert the guard or disabled control explicitly. Never swallow divergence.

Report the exact paths, runner, seed if applicable, reduced steps, expected versus observed failure, and red/green results. Distinguish a manual Vitest replay from a browser-confirmed finding. If only a reproducer was requested, leave the production code untouched and state that the regression currently fails.
