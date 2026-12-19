# Does the button do what the model promises?

A disconnected button can pass a rendering check. Both the mounted label and a fresh render still say “0”. Give `defineModelView` a `controls` mapping to test the transition itself.

The [stepper scenario](../examples/components/stepper.bombadil.tsx) has two guarded actions, Add and Remove. Max calls `set(2)`. A single model specification drives both the UI and an independent reference model.

```tsx
import { defineModelView } from 'preact-bombadil';
import { stepper } from './stepper.bombadil.js';

export default defineModelView(stepper, {
  render: m => (
    <>
      <button disabled={m.quantity.value === 0} onClick={m.remove}>
        Remove
      </button>
      <output>{m.quantity.value}</output>
      <button disabled={m.quantity.value === 2} onClick={m.add}>
        Add
      </button>
      <button onClick={() => m.set(2)}>Max</button>
    </>
  ),
  controls: {
    add: 'Add',
    remove: 'Remove',
    set: [{ input: [2], target: 'Max' }]
  },
  project: root => root.querySelector('output')!.textContent
});
```

Each key is a command name. A string identifies a button by accessible name. For another element or changing text, use a query such as `add: screen => screen.queryByTestId('add')`. Return `null` when the target is absent. Each target must be unique. For choices, list the exact trace inputs that this view owns. `autoModel` records argument tuples. A manual `choose` records each value directly.

The runner exercises only mapped controls. Omit `controls` to drive the model directly, or provide `actions` instead for arbitrary interactions. The three modes share the model properties and fresh-render comparison.

## What fails

- **controlsMatchModel** checks each mapping initially and after every action. An available command needs an available control. A guarded command needs a missing or disabled control. This includes `aria-disabled="true"`. The check tests availability, not whether a custom ARIA control suppresses all input. Only Chrome checks hit testing for actual clicks.
- **matchesModelCommand** checks the resulting model state. The live view gets a click. A second isolated model gets the intended command, including arguments. A dropped handler, a duplicate update or the wrong argument can leave them different. Inline handlers work. Equivalent end states are indistinguishable, so use a separate assertion for call counts or side effects.
- **matchesFreshRender** checks the settled live DOM against a detached render of the live model. It can catch a missing subscription even when the command changed the correct signal.
- **observationsArePure** checks that the two observed model states still match their pre-check snapshots after running properties, looking up controls and unmounting the reference tree. Writes that are reverted before the check or hidden by the projection are invisible.

Run the [disconnected example](../examples/components/stepper-bug.bombadil.tsx) from this workspace after `pnpm build`.

```sh
pnpm bombadil catalog examples/components/stepper-bug.bombadil.tsx --dom --save
pnpm exec vitest run examples/components/stepper-bug.regression.test.ts
```

Expect a one-step failure after `['add']`. The UI model has quantity 0 and the reference has 1. Change `stepperView(false)` to `stepperView(true)` and run the unchanged regression. Use `explore` without `--dom` for trusted Chrome clicks.

## Inspect reachable states

```sh
pnpm bombadil catalog examples/components/stepper.bombadil.tsx --dom --require-action remove
```

Open the reported `verification.json`. There are three observed states and seven transitions. The shortest path from 0 to 2 uses Max. In a jsdom Vitest test, you can replay the graph directly.

```ts
import { catalog } from 'preact-bombadil';
import scenario from './stepper.bombadil.js';

const graph = await catalog(scenario);
for (const state of graph.states) await scenario.replay(state.steps);
```

`catalog` is also exported by `@preact-bombadil/signals` for pure models. It tries each enabled input in breadth-first order. Every edge starts from a fresh fixture and replays its prefix. A changed observation or enabled set during replay is a setup error. Properties run during exploration. A CLI violation goes through the usual shrinking and fresh-process verification before test generation.

A state is identified by its JSON observation and enabled steps. Two histories can look the same and behave differently later. Include every field needed to predict subsequent transitions, and keep random `check` campaigns for longer histories. The graph describes the projection you chose. A terminal initial state can have zero transitions. Use `--require-action` to demand specific coverage.

| CLI limit           | API option       | Default |
| ------------------- | ---------------- | ------- |
| `--max-depth`       | `maxDepth`       | 12      |
| `--max-states`      | `maxStates`      | 100     |
| `--max-transitions` | `maxTransitions` | 500     |

A partial graph reports the blocking limit in `truncated`. The CLI writes that graph and exits 1. A completed graph has `truncated: null`. Use small finite input domains. The cost includes replaying prefixes. Snapshots can contain application data, so use fake inputs and keep artifacts private.

## Choose a projection

Models record exposed signals, computeds, plain scalar fields, array lengths and the pending entries of exposed `requests()` queues, keyed by path. Exposed `fakeFetch()` queues contribute only pending IDs and lanes. If two otherwise identical requests could yield different responses, include the relevant snapshot fields in a custom observation. Keep sensitive data out of lanes and observations. Custom getters, private fields, closures, timers and Map contents need an explicit projection. For non-JSON data or intentionally variable fields, provide `observe: m => ({ ids: [...m.ids.peek()] })` on `autoModel` or `defineModel`. Use the same projection for comparing commands and cataloguing. A model view adds the `project` result for the DOM. A standalone `defineComponent` needs its own `observe: ({ root }) => root.textContent` or another JSON projection for `catalog`.

Both instances must start in the same state and own their signals. Keep guards, projections, input generation and render functions pure. The runner executes application code twice in paired mode. Use isolated fakes for I/O and avoid effects that change shared state. A reference command that throws is a setup or settling problem. Check the model alone first.

For actions on changing data, return the currently valid argument tuples from `inputs`. For example, `inputs: { remove: m => m.ids.peek().map(id => [id] as const) }` offers one removal per ID. An empty computed list disables removal until an ID appears. Static lists must be nonempty and all tuples must be distinct.
