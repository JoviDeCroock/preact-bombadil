// Capture queues created during setup or used by an action. Never keep global
// context across an await (independent model checks can run concurrently).
export type Pending = () => { id: number; lane: string }[];

export function pendingHint(queues: Set<Pending>) {
  const entries = Array.from(queues).flatMap(get =>
    get().map(({ id, lane }) => '#' + id + ' (' + JSON.stringify(lane) + ')')
  );
  return entries.length ? ' Pending requests: ' + entries.join(', ') + '.' : '';
}

let current: Set<Pending> | undefined;
export function trackRequests<T>(queues: Set<Pending>, run: () => T): T {
  const previous = current;
  current = queues;
  try {
    return run();
  } finally {
    current = previous;
  }
}

const queue = Symbol.for('preact-bombadil.requests');
export function pendingRequests(value: object): readonly unknown[] | undefined {
  if (!Object.hasOwn(value, queue)) return;
  const project = Reflect.get(value, queue);
  return typeof project === 'function'
    ? project()
    : (value as { pending: readonly unknown[] }).pending;
}

// A fetch queue projects stable identities without serializing headers or bodies.
export function describeQueue<T extends object>(
  api: T,
  project: () => readonly unknown[]
): T {
  return Object.defineProperty(api, queue, { value: project });
}

/** Replace an async dependency with requests the scenario can finish in any order. */
export function requests<Input, Output>(
  options: {
    /** Stable response identity, e.g. route and account, independent of send order. */
    lane?: (input: Input) => string;
    /** Capture the server's state synchronously, before returning to the caller. */
    onSend?: (input: Input, id: number) => void;
  } = {}
) {
  const waiting = new Map<
    number,
    {
      input: Input;
      lane: string;
      resolve: (value: Output) => void;
      reject: (reason: unknown) => void;
    }
  >();
  const describe = () => Array.from(waiting, ([id, { lane }]) => ({ id, lane }));
  current?.add(describe);
  let nextId = 1;
  function take(id: number) {
    const entry = waiting.get(id);
    if (!entry) throw new Error(`Request ${id} is not pending`);
    waiting.delete(id);
    return entry;
  }
  const api = {
    send(input: Input): Promise<Output> {
      current?.add(describe);
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const lane = options.lane?.(input) ?? 'default';
        waiting.set(id, { input, lane, resolve, reject });
        try {
          options.onSend?.(input, id);
        } catch (error) {
          waiting.delete(id);
          reject(error);
        }
      });
    },
    get pending() {
      // A whenSettled guard may be the first synchronous access after async setup.
      current?.add(describe);
      return Array.from(waiting, ([id, { input }]) => ({ id, input }));
    },
    get lanes() {
      current?.add(describe);
      return Array.from(new Set(Array.from(waiting.values(), item => item.lane)));
    },
    pendingIn(lane: string) {
      current?.add(describe);
      let count = 0;
      for (const entry of waiting.values()) if (entry.lane === lane) count++;
      return count;
    },
    oldest(lane: string) {
      current?.add(describe);
      for (const [id, entry] of waiting)
        if (entry.lane === lane) return { id, input: entry.input };
      throw new Error('No pending request in lane ' + lane);
    },
    resolve(id: number, value: Output) {
      take(id).resolve(value);
    },
    reject(id: number, reason: unknown) {
      take(id).reject(reason);
    }
  };
  return Object.defineProperty(api, queue, { value: true });
}
