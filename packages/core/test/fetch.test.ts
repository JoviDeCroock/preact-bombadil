import { expect, expectTypeOf, it } from 'vitest';
import {
  defineScenario,
  fakeFetch,
  pendingRequests,
  type Scope
} from '@preact-bombadil/core';

function fixture() {
  const cleanups: (() => unknown)[] = [];
  const scope: Scope = {
    onCleanup: fn => {
      cleanups.push(fn);
    }
  };
  return {
    scope,
    dispose: () => {
      while (cleanups.length) cleanups.pop()!();
    }
  };
}

it('captures independent send-time snapshots and resolves stable lanes in either order', async () => {
  const { scope, dispose } = fixture();
  const server = { items: ['first'] };
  const real = globalThis.fetch;
  try {
    const net = fakeFetch(scope, {
      baseURL: 'https://example.test/api/',
      lane: call => call.method + ' ' + call.headers.get('x-team'),
      capture: () => server
    });
    expectTypeOf<(typeof net.pending)[number]['input']['snapshot']>().toEqualTypeOf<
      typeof server
    >();
    const first = fetch('items?x=1', { headers: { 'X-Team': 'A' } });
    server.items.push('second');
    const second = fetch(
      new Request('https://example.test/api/items', { headers: { 'x-team': 'B' } })
    );
    const third = fetch(new URL('https://example.test/api/items'), {
      headers: { 'x-team': 'A' }
    });
    expect(net.lanes).toEqual(['GET A', 'GET B']);
    expect(net.oldest('GET A').input.path).toBe('/api/items?x=1');
    expect(net.pendingIn('GET A')).toBe(2);
    expect(pendingRequests(net)).toEqual([
      { id: 1, lane: 'GET A' },
      { id: 2, lane: 'GET B' },
      { id: 3, lane: 'GET A' }
    ]);
    const serve = net.respond(call => Response.json(call.snapshot));
    expect(serve.map(v => v.input)).toEqual(['GET A', 'GET B']);
    await serve[1]!.run();
    await expect((await second).json()).resolves.toEqual({ items: ['first', 'second'] });
    await serve[0]!.run();
    await expect((await first).json()).resolves.toEqual({ items: ['first'] });
    net.json('GET A', { error: 'offline' }, { status: 503 });
    expect((await third).status).toBe(503);
    expect(net.pending).toEqual([]);
  } finally {
    dispose();
  }
  expect(globalThis.fetch).toBe(real);
});

it('supports explicit injection, JSON bodies, nested sends, and transport failures', async () => {
  const { scope, dispose } = fixture();
  const real = globalThis.fetch;
  const net = fakeFetch(scope, { install: false });
  expectTypeOf<
    (typeof net.pending)[number]['input']['snapshot']
  >().toEqualTypeOf<undefined>();
  const optional = fakeFetch<string>(scope, { install: false });
  expectTypeOf<(typeof optional.pending)[number]['input']['snapshot']>().toEqualTypeOf<
    string | undefined
  >();
  expect(globalThis.fetch).toBe(real);
  const post = net
    .fetch('/messages', { method: 'post', body: JSON.stringify({ name: 'one' }) })
    .then(() => net.fetch('/messages?page=2'));
  const serve = net.respond(async ({ request }) => {
    expect(await request.clone().json()).toEqual({ name: 'one' });
    return new Response(null, { status: 204 });
  });
  expect(serve[0]!.input).toBe('POST /messages');
  await serve[0]!.run();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(net.lanes).toEqual(['GET /messages']);
  net.reject('GET /messages');
  await expect(post).rejects.toThrow('Failed to fetch');
  dispose();
  await expect(net.fetch('/after')).rejects.toThrow('disposed');
});

it('aborts only the matching request, including pre-aborted requests', async () => {
  const { scope, dispose } = fixture();
  const net = fakeFetch(scope, { install: false });
  const controller = new AbortController();
  const first = net.fetch('/list', { signal: controller.signal });
  const next = net.fetch('/list');
  controller.abort(new Error('cancelled'));
  await expect(first).rejects.toThrow('cancelled');
  await expect(net.fetch('/list', { signal: controller.signal })).rejects.toThrow(
    'cancelled'
  );
  expect(net.pending.map(p => p.id)).toEqual([2]);
  net.resolve(2, new Response('ok'));
  expect(await (await next).text()).toBe('ok');
  expect(() => net.json(1, {})).toThrow('not pending');
  dispose();
});

it('restores global fetch on failed setup and rejects overlapping global fixtures', async () => {
  const original = globalThis.fetch;
  const scenario = defineScenario({
    setup: scope => {
      fakeFetch(scope);
      fakeFetch(scope);
    },
    actions: () => ({}),
    properties: { ok: () => true }
  });
  await expect(scenario.open()).rejects.toThrow('Another fixture owns global fetch');
  expect(globalThis.fetch).toBe(original);
});

it('replays the same fetch interaction after a failure and cleans up each attempt', async () => {
  const original = globalThis.fetch;
  const scenario = defineScenario({
    setup(scope) {
      const net = fakeFetch(scope);
      const state = { status: 0 };
      void fetch('/items?page=1').then(res => {
        state.status = res.status;
      });
      return { net, state };
    },
    actions: ({ net }) => ({
      fail: net.respond(() => new Response(null, { status: 503 }))
    }),
    properties: { ok: ({ state }) => state.status !== 503 }
  });
  for (let i = 0; i < 2; i++) {
    await expect(scenario.replay([['fail', 'GET /items']])).rejects.toMatchObject({
      property: 'ok'
    });
    expect(globalThis.fetch).toBe(original);
  }
});
