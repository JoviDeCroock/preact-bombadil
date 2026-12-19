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
    displayed.value = null;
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
      return { net, store, selected: null as Currency | null };
    },
    actions: m => ({
      switchCurrency:
        m.net.pending.length < 3 &&
        (() => {
          m.selected = m.selected === 'USD' ? 'EUR' : 'USD';
          void m.store.load(m.selected);
        }),
      respond: m.net.respond(call => Response.json(call.snapshot)),
      unavailable: m.net.respond(() => new Response(null, { status: 503 }))
    }),
    properties: {
      stopsLoading: whenSettled(
        m => m.net,
        m => !m.store.loading.peek()
      ),
      selectedCurrency: when(
        m => m.selected !== null,
        ({ store, selected, net }) => {
          const shown = store.displayed.peek();
          if (shown !== null && shown !== selected)
            return `Showing ${shown} for ${selected}`;
          const pending = net.pendingIn(selected!) > 0;
          return (
            store.loading.peek() === pending ||
            `Loading state disagrees with pending requests for ${selected}`
          );
        }
      )
    }
  });
}

export default quoteScenario(true);
