/** Replace a single-argument async dependency with requests the scenario can finish in any order. */
export function requests<Input, Output>() {
  const waiting = new Map<
    number,
    {
      input: Input;
      resolve: (value: Output) => void;
      reject: (reason: unknown) => void;
    }
  >();
  let nextId = 1;
  function take(id: number) {
    const entry = waiting.get(id);
    if (!entry) throw new Error(`Request ${id} is not pending`);
    waiting.delete(id);
    return entry;
  }
  return {
    send(input: Input): Promise<Output> {
      return new Promise((resolve, reject) => {
        waiting.set(nextId++, { input, resolve, reject });
      });
    },
    get pending() {
      return Array.from(waiting, ([id, { input }]) => ({ id, input }));
    },
    resolve(id: number, value: Output) {
      take(id).resolve(value);
    },
    reject(id: number, reason: unknown) {
      take(id).reject(reason);
    }
  };
}
