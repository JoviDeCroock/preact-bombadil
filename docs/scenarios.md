# Writing scenarios

A scenario owns a fresh fixture, a set of currently possible actions, and named properties. A check opens many fixtures. Replaying a failure opens another. Keep mutable state inside `props`, `create` or `setup` so every attempt starts in the same state.

## Start with an observable promise

A useful property explains what a user expects after any interaction. For a quantity picker, the displayed value should respect the latest limit, including limits changed by the parent. For a cart, calculate the expected total from price and quantity independently of the computed total displayed by the UI.

Properties run once after setup and after each action. They may be async. Return `true` for success and `false` or a diagnostic string for failure. An exception in a property is a failure of that named property. An unhandled exception during an action fails the built-in `noActionErrors` property, including errors in the action code itself. Setup, action enumeration, settling and cleanup errors are reported separately.

```ts
properties: {
  totalMatches({ screen, props }) {
    const { quantity, price } = snapshot(props.cart);
    const shown = screen.getByRole('status', { name: 'Total cents' }).textContent;
    return shown === String(quantity * price) ||
      `Expected ${quantity * price} cents, saw ${shown}`;
  }
}
```

Check the [complete cart view](../examples/components/cart-view.bombadil.tsx). A stale subscription can leave the model correct while its UI is wrong. A separate [model check](../examples/models/cart.bombadil.ts) can catch a stale computed value even when there is no UI.

## Offer meaningful actions

The runner calls `actions(context)` when choosing and replaying steps. Keep this function free of side effects. Put changes inside action callbacks.

| Action           | Example                                                                  | Recorded step     |
| ---------------- | ------------------------------------------------------------------------ | ----------------- |
| Command          | `reset: () => cart.clear()`                                              | `"reset"`         |
| Guarded command  | `remove: cart.quantity.value > 0 && cart.remove`                         | `"remove"`        |
| Choice of inputs | `price: choose([0, 125, 300], cart.updatePrice)`                         | `["price", 125]`  |
| Browser target   | `save: click(screen.queryByRole('button', { name: 'Save' }))`            | `"save"`          |
| Dynamic targets  | `select: clickEach(ids, id => screen.getByRole('button', { name: id }))` | `["select", "B"]` |

- Return `false`, `undefined`, `null` or an empty list to make an action unavailable. A missing required element in `getByRole` raises an error. Use `queryByRole` for controls that may be absent.
- Use small, deliberate input domains. Try zero, boundaries, duplicates in the application data and unexpected orderings. Within one action the choices need distinct JSON identities. Dates, cyclic objects, undefined, non-finite numbers and sparse arrays cannot round-trip in traces.
- Choose stable IDs for rows. An action on row B should still select B after rows move. Give each clickable element one action.
- A replay checks availability again at each step. A removed action or an input that is no longer available makes the replay fail explicitly.

## Drive a component

`defineComponent` mounts one Preact root per attempt. It supplies the following helpers to `actions`, `properties` and the optional `settle` callback.

| Helper                                   | Use                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| `screen`                                 | Testing Library queries scoped to the document body, including portals                      |
| `root`                                   | The fixture container, for queries limited to that subtree                                  |
| `props`, `setProps(patch)`               | Read current props or merge a patch and rerender without resetting component state          |
| `mounted`, `unmount()`, `remount()`      | Exercise resource cleanup and state resets. Remount uses the latest props                   |
| `click(element)`, `clickEach(ids, find)` | Declare browser targets. Hidden, inert, detached and natively disabled controls are skipped |
| `user`                                   | Testing Library user-event session for commands such as `() => user.keyboard('{Escape}')`   |

The runner wraps interactions in Preact's `act`. Component and model checks let queued promise continuations run before testing the result. Chrome also waits for [frame-deferred Signals effects](automatic.md#keep-the-live-tree-mounted). During an interaction, the component adapter listens for uncaught errors and promise rejections in the browser or jsdom worker. Run one component scenario at a time in each worker.

Projects that include both DOM and Cloudflare Workers types can pass a native select to the fixture's `user.selectOptions` and `user.deselectOptions` directly. For example, `const select = root.querySelector('select')` gives you a typed target for `pick: select && (() => user.selectOptions(select, 'red'))`. The fixture accounts for the conflicting `Element.remove()` declarations.

Use `settle` for additional work that has a definite completion signal. It runs after setup and each action, before properties. The runner cannot infer when arbitrary timers, network activity or background work are done. If progress needs a later action, keep that work pending instead of awaiting it in `settle`.

Use `callback<[number]>()` as a prop to record calls for a property. A handler such as `callback((n: number) => n * 2)` also returns its result to the component. Inspect `.calls` or reset with `.clear()`. Instantiate the recorder inside the props factory.

## Control a timer

Create a fresh `clock()` in the fixture and pass its `setTimeout` and `clearTimeout` to the application as dependencies. Offer an action like `expire: time.pending > 0 && (() => time.advance(4000))` to dismiss a four-second toast immediately. The clock starts at `time.now === 0` and drains promise work between callbacks. It works in Vitest and Chrome. Global timers, animation frames and `Date.now()` keep using host time.

## Explore request order without timers

Inject `requests<Input, Output>()` in place of a network dependency. Its `send` function returns a promise. Each pending request has a stable ID and input. Expose responses and rejections as actions and cap the number of pending requests.

```ts
actions: ({ props: { api, query }, setProps }) => ({
  search:
    api.pending.length < 3 &&
    choose(
      ['pre', 'preact', 'signals'].filter(term => term !== query),
      term => setProps({ query: term })
    ),
  respond: choose(api.pending, ({ id, input }) => api.resolve(id, input)),
  fail: choose(api.pending, ({ id }) => api.reject(id, Error('Unavailable')))
});
```

If `load()` waits for a response, use `load: () => { void model.load() }` so the runner can reach the response action. Handle rejection in the model. Returning the pending promise blocks the next action. The default `actionTimeoutMs` is 5000 for each action and each settle hook. Timeouts are fixture errors and show pending request IDs when the queue was captured during setup or the action. Timing out does not cancel application work. Register cleanup for external resources.

For many interleaved calls, recording the entire request makes a trace sensitive to earlier IDs. Use a stable group name when the oldest request in each group can be answered first. The [inbox example](../examples/models/inbox.bombadil.ts) captures the server state at send time, even for requests started inside a promise callback.

```ts
const sent = new Map<number, boolean>();
const api = requests<string, boolean>({
  lane: folder => folder,
  onSend: (folder, id) => sent.set(id, server.isUnread(folder))
});

const respond = choose(api.lanes, lane => {
  const { id } = api.oldest(lane);
  api.resolve(id, sent.get(id)!);
  sent.delete(id);
});
```

Build `respond` inside `actions` on every step. This records `['respond', 'work']` regardless of earlier requests. Keep `choose(api.pending, …)` for arbitrary order within a group.

The [search example](../examples/components/search.bombadil.tsx) checks that the current query owns the result. The following replay finishes the newer request first and delivers the stale result last.

```ts
await search.replay([
  ['search', 'pre'],
  ['search', 'preact'],
  ['respond', { id: 2, input: 'preact' }],
  ['respond', { id: 1, input: 'pre' }]
]);
```

## Test Signals without a DOM

`defineModel` works with `createModel` instances and plain objects containing signals. You choose the methods to exercise, their arguments and the expected behavior.

```ts
import { choose, defineModel, snapshot } from '@preact-bombadil/signals';
import { Cart } from './cart.js';

export default defineModel({
  create: () => new Cart(),
  actions: cart => ({
    add: cart.add,
    remove: cart.quantity.value > 0 && cart.remove,
    updatePrice: choose([0, 125, 300], cart.updatePrice)
  }),
  properties: {
    totalMatches(cart) {
      const { quantity, price, total } = snapshot(cart);
      return total === quantity * price;
    }
  }
});
```

- `snapshot(model)` reads signal values without subscribing, visits nested enumerable fields and arrays, and skips methods. Signal contents and opaque values such as dates and maps are returned by reference. Copy mutable data if you need a historical value.
- `snapshotAsync(result)` reads an async computed's `value`, `pending`, `settled`, `failed` and `error` together without subscribing. Use `failed` to distinguish a rejection with `undefined` from a successful empty result. The [refresh scenario](../examples/models/refresh.bombadil.ts) uses `asyncComputed` from Signals Core 1.15 and controls completion order with `requests`.
- `record(scope, signalOrReader)` collects the values observed by an effect, starting with the initial value. You can assert that a batch only exposed the final value. The observer stops when the fixture is disposed.
- `defineModel` registers the returned object's `Symbol.dispose` when present. For a model created inside component props, use `props: scope => ({ cart: ownModel(scope, new Cart()) })`. Register any other resource with `scope.onCleanup`. Cleanups run in reverse order, even after a failure.
- When a component calls `useModel`, the component owns that model. The [room example](../examples/components/room.bombadil.tsx) hides a component, changes a signal and mounts it again. It checks active subscriptions while mounted and verifies that the final unmount leaves none.
- If a method depends on `this`, call it through its object, for example `add: () => cart.add()`.

See the [Signals tests](../packages/signals/test/signals.test.ts) for effect histories, batching and disposal. See [running and debugging](running.md) to turn a counterexample into a test.
