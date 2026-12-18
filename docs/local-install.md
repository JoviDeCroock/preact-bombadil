# Try local packages in a Preact app

Use local package archives to test the integration in another app without publishing or linking a second copy of Preact.

From this workspace, run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm pack:local
```

The build produces four archives in `.bombadil/packages/`. Copy the four matching versions into a `vendor/` directory in the consumer app. Substitute the current version for `0.0.0` in the filenames below. The core archive must be available to all three other packages. Install only the adapters you plan to use.

## pnpm

In the consumer's `pnpm-workspace.yaml`, merge the local core path into `overrides`. The path is relative to that workspace root. The CLI uses esbuild for browser fixtures. With pnpm 11, allow its installation script if your project hasn't already done so.

```yaml
overrides:
  '@preact-bombadil/core': file:./vendor/preact-bombadil-core-0.0.0.tgz
allowBuilds:
  esbuild: true
```

Run the following from the app root. Keep the project's existing compatible versions of Vitest, jsdom and Signals Core if installed.

```sh
pnpm add -D ./vendor/preact-bombadil*.tgz vitest@5 jsdom@27 @preact/signals-core@1
```

## npm

With npm 11, install the local core first so the other archives can resolve it.

```sh
npm install -D ./vendor/preact-bombadil-core-0.0.0.tgz vitest@5 jsdom@27 @preact/signals-core@1
npm install -D ./vendor/preact-bombadil-0.0.0.tgz \
  ./vendor/preact-bombadil-signals-0.0.0.tgz ./vendor/preact-bombadil-cli-0.0.0.tgz
```

## Run the installed CLI

Configure Vitest for Preact JSX and add a [scenario](scenarios.md) with a default export. For example, copy [the quantity scenario](../examples/components/quantity.bombadil.tsx) and [the deliberate bug](../examples/components/quantity-bug.bombadil.tsx) into the same directory. With pnpm, run the commands below. With npm, replace `pnpm exec` with `npx --no-install`.

```sh
pnpm exec preact-bombadil check quantity.bombadil.tsx --dom --seed 20 --runs 3 --steps 10
pnpm exec preact-bombadil explore quantity-bug.bombadil.tsx --write-test quantity-bug.test.ts
pnpm exec vitest run quantity-bug.test.ts
```

The broken example should exit 2 when the explorer finds a violation. If confirmed, the last command runs the new test against that same scenario. Change `quantityScenario(false)` to `quantityScenario(true)` in the bug module and rerun the test.

You can use `check` and `scenario.replay` directly in Vitest without the CLI package. A pure Signals project only needs the core and Signals archives and a compatible `@preact/signals-core`. It can run without jsdom or Chrome.
