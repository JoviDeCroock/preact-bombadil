import { choose, type Awaitable, type Variant } from './actions.js';
import { describeQueue, requests } from './requests.js';
import type { Scope } from './scenario.js';

export interface FetchCall {
  readonly method: string;
  readonly url: URL;
  /** Path including the query, with no origin or fragment. */
  readonly path: string;
  readonly headers: Headers;
  /** Use request.clone().json() to read a body without consuming the request. */
  readonly request: Request;
}

export interface FetchRequest<T> extends FetchCall {
  readonly lane: string;
  readonly snapshot: T;
}

export interface FetchOptions<T = undefined> {
  /** Set to false to inject the returned fetch function without replacing global fetch. */
  install?: boolean;
  baseURL?: string | URL;
  /** Group requests by a stable identity. Defaults to method and pathname. */
  lane?: (call: FetchCall) => string;
  /** Read synchronously. A structured clone freezes the observation in time. */
  capture?: (call: FetchCall) => T;
}

let installed = false;

/** Control real Request and Response objects without performing network I/O. */
export function fakeFetch<T>(
  scope: Scope,
  options: FetchOptions<T> & { capture: (call: FetchCall) => T }
): ReturnType<typeof createFetch<T>>;
export function fakeFetch<T = undefined>(
  scope: Scope,
  options?: FetchOptions<T>
): ReturnType<typeof createFetch<T | undefined>>;
export function fakeFetch<T>(scope: Scope, options: FetchOptions<T> = {}) {
  return createFetch(scope, options);
}

function createFetch<T>(scope: Scope, options: FetchOptions<T>) {
  const install = options.install !== false;
  if (install && installed)
    throw new Error(
      'Another fixture owns global fetch. Use install: false and inject net.fetch for concurrent fixtures.'
    );
  const base = new URL(options.baseURL ?? 'http://localhost/');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  let closed = false;
  const listeners = new Map<number, () => void>();
  const api = requests<FetchRequest<T>, Response>({
    lane: call => call.lane,
    onSend({ request }, id) {
      const { signal } = request;
      const abort = () => reject(id, signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      listeners.set(id, () => signal.removeEventListener('abort', abort));
    }
  });

  function active() {
    if (closed) throw new Error('This fetch fixture has been disposed');
  }
  function take(target: string | number) {
    active();
    const id = typeof target === 'string' ? api.oldest(target).id : target;
    listeners.get(id)?.();
    listeners.delete(id);
    return id;
  }
  function resolve(target: string | number, response: Response) {
    if (!(response instanceof Response))
      throw new TypeError('Expected a Response. Use Response.json(data) for JSON.');
    api.resolve(take(target), response);
  }
  function reject(
    target: string | number,
    reason: unknown = new TypeError('Failed to fetch')
  ) {
    api.reject(take(target), reason);
  }
  const fetch: typeof globalThis.fetch = async (input, init) => {
    active();
    const request = new Request(
      input instanceof Request ? input : new URL(String(input), base),
      init
    );
    const url = new URL(request.url);
    const call: FetchCall = {
      request,
      method: request.method,
      url,
      headers: request.headers,
      path: url.pathname + url.search
    };
    request.signal.throwIfAborted();
    const lane = options.lane ? options.lane(call) : call.method + ' ' + url.pathname;
    if (typeof lane !== 'string' || !lane.length)
      throw new TypeError('Expected a non-empty fetch lane');
    const snapshot = structuredClone(options.capture?.(call)) as T;
    request.signal.throwIfAborted();
    return api.send({ ...call, lane, snapshot });
  };

  scope.onCleanup(() => {
    closed = true;
    for (const detach of listeners.values()) detach();
    listeners.clear();
    if (install) {
      installed = false;
      if (globalThis.fetch === fetch) {
        if (previous) Object.defineProperty(globalThis, 'fetch', previous);
        else Reflect.deleteProperty(globalThis, 'fetch');
      }
    }
  });
  if (install) {
    globalThis.fetch = fetch;
    installed = true;
  }
  const net = {
    fetch,
    get pending() {
      return api.pending;
    },
    get lanes() {
      return api.lanes;
    },
    oldest: api.oldest,
    pendingIn: api.pendingIn,
    resolve,
    reject,
    json(target: string | number, body: unknown, init?: ResponseInit) {
      resolve(target, Response.json(body, init));
    },
    /** One action variant per lane, serving the oldest request in that lane. */
    respond(
      handler: (call: FetchRequest<T>) => Awaitable<Response>
    ): readonly Variant<string>[] {
      return choose(api.lanes, async lane => {
        const { id, input } = api.oldest(lane);
        resolve(id, await handler(input));
      });
    }
  };
  return describeQueue(net, () =>
    api.pending.map(({ id, input }) => ({ id, lane: input.lane }))
  );
}
