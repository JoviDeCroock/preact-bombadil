import { signal } from '@preact/signals-core';
import { defineModel, fakeFetch, when, whenSettled } from '@preact-bombadil/signals';

type Currency = 'EUR' | 'USD';

function quoteStore(protect: boolean) {
  const currency = signal<Currency>('EUR');
  const displayed = signal<Currency | null>(null);
  const loading = signal(false);
  let latest = 0;
  async function load(next: Currency) {
    currency.value = next;
    loading.value = true;
    const token = ++latest;
    const response = await fetch('/quote?currency=' + next);
    const value = response.ok
      ? ((await response.json()) as { currency: Currency }).currency
      : null;
    if (protect && token !== latest) return;
    displayed.value = value;
    loading.value = false;
  }
  return { currency, displayed, loading, load };
}

export function quoteScenario(protect: boolean) {
  return defineModel({
    create(scope) {
      const net = fakeFetch(scope, {
        lane: call => call.url.searchParams.get('currency')!,
        capture: call => ({ currency: call.url.searchParams.get('currency') })
      });
      const store = quoteStore(protect);
      void store.load('EUR');
      return { net, store };
    },
    actions: ({ net, store }) => ({
      switchCurrency:
        net.pending.length < 3 &&
        (() => {
          void store.load(store.currency.peek() === 'EUR' ? 'USD' : 'EUR');
        }),
      respond: net.respond(call => Response.json(call.snapshot)),
      unavailable: net.respond(() => new Response(null, { status: 503 }))
    }),
    properties: {
      stopsLoading: whenSettled(
        m => m.net,
        m => !m.store.loading.peek()
      ),
      selectedCurrency: when(
        m => !m.store.loading.peek() && m.store.displayed.peek() !== null,
        ({ store }) =>
          store.displayed.peek() === store.currency.peek() ||
          `Showing ${store.displayed.peek()} for ${store.currency.peek()}`
      )
    }
  });
}

export default quoteScenario(true);
