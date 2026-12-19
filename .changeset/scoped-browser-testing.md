---
'@preact-bombadil/core': minor
'@preact-bombadil/signals': minor
'preact-bombadil': minor
'@preact-bombadil/cli': minor
---

Use `clock(scope, { install: true })` to control global timers and Date in Vitest and Chrome. Advance interval polling and timeouts with scenario actions while runner timeouts stay on host time.

Opt into `installDomShims(scope)` for basic dialog and popover state in jsdom. Native Chrome behavior and existing polyfills stay intact.

Show pending request IDs and lane names when a named property skips at the final replay step or an action times out.
