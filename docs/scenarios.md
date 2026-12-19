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

When the app accepts injected timers, pass a fresh `clock()` as a dependency. This leaves host time alone and allows a separate clock for each model.

For existing code that calls global timers, use `clock(scope, { install: true })` inside `props` or `create` before constructing the app. Import `clock` from `preact-bombadil` or `@preact-bombadil/signals`. The [toast scenario](../examples/components/toast.bombadil.tsx) replaces a message just before the old timer expires. The replacement should get a full four seconds.

```ts
await toast.replay([['advance', 3999], 'replace', ['advance', 1], ['advance', 3999]]);
```

- Offer time as an action, such as `advance: choose([1, 3999, 4000], ms => props.time.advance(ms))`. The clock runs callbacks in deadline order and drains promise work between them. A poll that starts a request needs a separate response action. An action waiting on a future timer prevents the runner from reaching the advance step.
- The installed clock controls `setTimeout`, `setInterval`, their clear functions, `Date.now()`, `Date()` and `new Date()` in the fixture's global environment. The initial time defaults to zero. Set `now` in milliseconds to start at a fixed date. Use `time.now` and `time.pending` to inspect it. Add them to a custom `observe` if they affect the states you want to distinguish in a catalog.
- Timer handles are numbers. Use function callbacks and avoid Node-specific handle methods. Code that captured a timer before setup, animation frames, `performance.now()` and the runner's timeouts still use host time.
- The fixture clears pending timers and restores globals on cleanup, including failed attempts. Use one installation at a time. Avoid combining it with Vitest fake timers, concurrent scenarios or paired models. For paired models inject one clock per store.

## Simulate dialog and popover state in jsdom

Use `installDomShims` from `preact-bombadil` when testing how a component responds to explicit opens and closes. Call it in `props` before the first render. Chrome keeps its native APIs.

```tsx
import { defineComponent, installDomShims } from 'preact-bombadil';

export default defineComponent({
  props(scope) {
    installDomShims(scope, { popover: false });
    return { events: { requested: 0, closed: 0 } };
  },
  render: ({ events }) => <dialog onClose={() => events.closed++}>Confirm</dialog>,
  actions: ({ root, props }) => {
    const dialog = root.querySelector('dialog')!;
    return {
      open: !dialog.open && (() => dialog.showModal()),
      close:
        dialog.open &&
        (() => {
          props.events.requested++;
          dialog.close();
          dialog.close();
        })
    };
  },
  properties: { oneClose: ({ props }) => props.events.closed === props.events.requested }
});
```

Omit the options for both families or pass `{ dialog: false }` for popovers alone. Each family installs only when all three methods are absent. A partial polyfill may still leave gaps. Run these fixtures sequentially in one document. Cleanup restores the prototypes and removes temporary styles.

- Dialogs support `show()`, `showModal()`, `close(value?)`, `open`, `returnValue` and a deferred `close` event. Closing an already closed dialog does nothing.
- Manual popovers support `showPopover()`, `hidePopover()`, `togglePopover()`, `beforetoggle` and deferred `toggle` events. Use the standalone selector in `panel.matches(':popover-open')` or `root.querySelector(':popover-open')`. Compound selectors and CSS pseudo-class rules are outside the shim. The shim uses a temporary data attribute on open panels.
- Use `explore` in Chrome to test focus, modal blocking, automatic dismissal, trusted Escape presses and user activation. A replay that calls `dialog.close()` directly can test the component's reaction to a close event. It cannot establish that the browser would have closed the dialog.

## Control fetch

For code that calls `fetch`, create a fresh `fakeFetch(scope)` inside `defineModel.create` or `defineComponent.props`, before starting the store or mounting the view. Import the helper from `@preact-bombadil/signals` or `preact-bombadil`. It replaces global fetch during the fixture and restores it on cleanup. For concurrent fixtures and paired models use `install: false` and inject each fixture's `net.fetch` into its store.

The [quote example](../examples/models/quote.bombadil.ts) switches currencies while a price is loading. This setup separates USD from EUR and remembers what the server saw when the request started.

```ts
const net = fakeFetch(scope, {
  lane: call => call.url.searchParams.get('currency')!,
  capture: call => ({ currency: call.url.searchParams.get('currency') })
});
```

Expose `net` in the fixture. For nested disposable stores return `{ net, store: ownModel(scope, new Store()) }`. Start requests without awaiting the pending response in the same action. Build response choices on every step.

```ts
actions: ({ net }) => ({
  respond: net.respond(call => Response.json(call.snapshot)),
  unavailable: net.respond(() => new Response(null, { status: 503 })),
  offline: choose(net.lanes, lane => net.reject(lane))
});
```

An HTTP error resolves fetch with a response. A transport failure rejects the promise. Exercise the paths your application handles. A request aborted via its signal rejects and leaves the queue.

- `baseURL` defaults to `http://localhost/` for relative paths. Calls expose `method`, `url`, `path` including the query, `headers` and `request`. For a POST body, use `await call.request.clone().json()` inside an async response handler.
- `capture` runs synchronously and the helper takes a structured clone of its result. For mutable server data, return the value at send time. An overlapping edit cannot change that snapshot.
- A lane groups requests by method and pathname by default. A custom lane must be a nonempty string. `net.respond` offers one choice per lane and answers its oldest request. Keep lanes stable and free of private data because they appear in traces.
- Inspect `net.pending` for entries with `id` and `input`, or use `net.oldest(lane)` and `net.pendingIn(lane)`. Pass a lane or numeric ID to `net.json(target, body, init?)`, `net.resolve(target, response)` or `net.reject(target, reason?)`. Use IDs to reorder replies within a lane.
- Only calls through the fake are queued. Inject it explicitly for code that captured a fetch reference at import time. Other network clients need their own fakes.

## Check a property only when it applies

Keep invariants such as “never show another account's data” active during loading. For a rule that requires a result, declare the condition so skips are counted.

```ts
properties: {
  stopsLoading: whenSettled(m => m.net, m => !m.store.loading.peek()),
  selectedCurrency: when(
    m => m.selected !== null,
    m => m.store.displayed.peek() === null || m.store.displayed.peek() === m.selected
  )
}
```

`when` takes a synchronous boolean guard. `whenSettled` tests whether one `requests()` or `fakeFetch()` queue is empty at that observation. It never waits for the next action. Here `selected` records the user's choice independently of the store. A guard based on whether the buggy result appeared could skip the check after the fix. Use [property coverage](running.md#check-which-properties-ran) to see how often a check ran. To prove a specific order, replay the sequence and require the property on the final step.

```ts
await quote.replay(['switchCurrency', ['respond', 'USD'], ['respond', 'EUR']], {
  property: 'selectedCurrency'
});
```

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
