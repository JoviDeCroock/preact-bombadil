# @preact-bombadil/signals

## 0.2.0

### Minor Changes

- [`fd3be19`](https://github.com/JoviDeCroock/preact-bombadil/commit/fd3be19607bce6e41f16b94064b0bed0d9346afb) Thanks [@JoviDeCroock](https://github.com/JoviDeCroock)! - Control fetch requests with scoped fakes, send-time snapshots and response actions. Track checked and skipped properties with `when` and `whenSettled`, require coverage across runners and flag skipped checks during named replay.

  Group confirmed regressions by scenario, name individual tests with `--title`, and save previously confirmed findings with `save --from` after replaying them in fresh processes. Preserve hand-edited tests and avoid duplicate cases.

- [`9a15cfc`](https://github.com/JoviDeCroock/preact-bombadil/commit/9a15cfc1b888bd54f767c04f4ab0d4882fd596c4) Thanks [@JoviDeCroock](https://github.com/JoviDeCroock)! - Bound action and settle waits, support background model commands, and shrink traces past disabled responses. Add request lanes, send-time hooks, an injectable clock, action weights and native browser key presses.

  Keep interrupted Vitest probes out of ordinary test runs, diagnose missing jsdom capabilities and reduce browser-only findings in Chrome. Report action coverage and preserve distinct generated regressions.

  Wait one animation frame before checking component properties in Chrome so deferred Signals effects can run. Accept native select elements in test projects that also load Workers types.

### Patch Changes

- Updated dependencies [[`fd3be19`](https://github.com/JoviDeCroock/preact-bombadil/commit/fd3be19607bce6e41f16b94064b0bed0d9346afb), [`9a15cfc`](https://github.com/JoviDeCroock/preact-bombadil/commit/9a15cfc1b888bd54f767c04f4ab0d4882fd596c4)]:
  - @preact-bombadil/core@0.2.0

## 0.1.0

### Minor Changes

- [`30d56e2`](https://github.com/JoviDeCroock/preact-bombadil/commit/30d56e2bf4e29fc04dfe5651c64dcebca5e86d35) Thanks [@JoviDeCroock](https://github.com/JoviDeCroock)! - Explore Preact components and Signals models, check their behavior after each action and turn confirmed failures into replayable Vitest tests.

### Patch Changes

- Updated dependencies [[`30d56e2`](https://github.com/JoviDeCroock/preact-bombadil/commit/30d56e2bf4e29fc04dfe5651c64dcebca5e86d35)]:
  - @preact-bombadil/core@0.1.0
