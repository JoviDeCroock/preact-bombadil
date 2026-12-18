/**
 * Let the current microtask queue drain, including tasks added by other promises.
 * A posted message gives us a new turn without a timer delay or a dependency
 * on fake clocks. Close both ports so they cannot keep a Node worker alive.
 */
export function afterMicrotasks(): Promise<void> {
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
