# preact-bombadil

Property-based tests for the components and state you write with Preact. Describe what a user can do and what must stay true. Keep a short failing interaction as a Vitest test.

This private workspace targets Node.js 22.12.0+ and pnpm 11.3.0. No packages are published.

## Design

- Model interactions as named actions with concrete, serializable inputs. Verify properties on mount and after each completed action.
- Run the same scenario in a browser with [Bombadil](https://antithesishq.github.io/bombadil/) or directly in a test. Replay from a fresh fixture and clean it up on every path.
- Keep signals and models usable in Node without requiring a DOM or a browser binary.
- Preserve failures as reviewable test source that can run without the explorer.
